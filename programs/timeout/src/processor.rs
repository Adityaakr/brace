//! Account plumbing: load and check accounts, call the policy, CPI Phoenix.

#[cfg(not(feature = "stub-venue"))]
use phoenix_rise::accounts::trader::{Trader, TraderHeader};
use phoenix_rise::ix::cpi::{
    CpiScratch,
    phoenix::{PlaceMarketOrderArgs, PlaceMarketOrderDelegated},
};
use phoenix_rise::ix::types::{OrderFlags, SelfTradeBehavior, Side};
use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::log::sol_log_data;
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::{Pubkey, create_program_address};
use pinocchio::sysvars::{Sysvar, clock::Clock, rent::Rent};

use crate::error::TimeoutError;
use crate::instruction::{ArmData, CrankData, GuardData, Tag, read_payload};
use crate::policy::{self, OrderSide};
use crate::state::{
    DELEGATE_SEED, FLAG_CUT_NEEDS_ATTESTER, FLAG_RESTORE_NEEDS_ATTESTER, PLAY_DISCRIMINATOR,
    PLAY_LEN, PLAY_SEED, PLAY_VERSION, Play, PlayStatus, PositionSide, load_play, load_play_mut,
};

/// Phoenix Eternal (perps) mainnet program.
#[cfg(not(feature = "stub-venue"))]
pub const PHOENIX_PROGRAM_ID: Pubkey =
    pinocchio_pubkey::pubkey!("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");

/// Devnet build (`--features stub-venue`): Phoenix has no devnet, so the
/// venue is `programs/stub-venue`, which speaks Phoenix's permission and
/// delegated-order instructions with a one-position trader account.
#[cfg(feature = "stub-venue")]
pub const PHOENIX_PROGRAM_ID: Pubkey =
    pinocchio_pubkey::pubkey!("StbhWC6a2vfDiTssZE3pnFW8jtcfeL6qWwKKeGSQLV6");
pub const SYSTEM_PROGRAM_ID: Pubkey = [0u8; 32];

/// Upper bound on Phoenix CPI accounts (12 fixed + trader index/buffer arenas).
const MAX_CPI_ACCOUNTS: usize = 40;
/// Fixed accounts of `Cut` and `Restore` before the dynamic arena tail.
const CRANK_FIXED_ACCOUNTS: usize = 12;

/// Event tags in `sol_log_data` (first field), parsed by the TS client.
pub const EVENT_ARMED: u8 = 1;
pub const EVENT_CUT: u8 = 2;
pub const EVENT_RESTORED: u8 = 3;
pub const EVENT_CLOSED: u8 = 4;

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (&tag, payload) = data.split_first().ok_or(TimeoutError::InvalidInstruction)?;
    match Tag::from_u8(tag).ok_or(TimeoutError::InvalidInstruction)? {
        Tag::Arm => arm(program_id, accounts, &read_payload::<ArmData>(payload)?),
        Tag::Cut => crank(
            program_id,
            accounts,
            &read_payload::<CrankData>(payload)?,
            Leg::Cut,
        ),
        Tag::Restore => crank(
            program_id,
            accounts,
            &read_payload::<CrankData>(payload)?,
            Leg::Restore,
        ),
        Tag::Cancel => cancel(program_id, accounts, payload),
        Tag::Close => close(program_id, accounts, payload),
        Tag::Guard => guard(accounts, &read_payload::<GuardData>(payload)?),
    }
}

// ---------------------------------------------------------------- arm

/// Accounts:
/// 0. `[signer, writable]` owner: Phoenix trader-account authority, pays rent and tips
/// 1. `[writable]` play PDA `["play", owner, play_id]`
/// 2. `[]` delegate PDA `["delegate", play]` (checked so later CPIs can sign)
/// 3. `[]` Phoenix trader account (cross or isolated subaccount)
/// 4. `[]` Phoenix orderbook (market)
/// 5. `[]` system program
///
/// The client puts Phoenix `CreatePermission` + `SetPermission` (position
/// authority bit, expiry = restore deadline, two signer actions) for the
/// delegate in the same transaction, right after this instruction.
fn arm(program_id: &Pubkey, accounts: &[AccountInfo], data: &ArmData) -> ProgramResult {
    let [
        owner,
        play_ai,
        delegate,
        trader_ai,
        orderbook_ai,
        system_program,
    ] = accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !owner.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if system_program.key() != &SYSTEM_PROGRAM_ID {
        return Err(TimeoutError::AccountMismatch.into());
    }

    let play_id = data.play_id.to_le_bytes();
    let play_bump = [data.play_bump];
    let expected_play =
        create_program_address(&[PLAY_SEED, owner.key(), &play_id, &play_bump], program_id)?;
    if play_ai.key() != &expected_play {
        return Err(TimeoutError::AccountMismatch.into());
    }
    let expected_delegate = create_program_address(
        &[DELEGATE_SEED, play_ai.key(), &[data.delegate_bump]],
        program_id,
    )?;
    if delegate.key() != &expected_delegate {
        return Err(TimeoutError::AccountMismatch.into());
    }

    let asset_id = read_orderbook_asset_id(orderbook_ai)?;
    check_trader_authority(trader_ai, owner.key())?;
    let position = read_position(trader_ai, asset_id)?;

    let clock = Clock::get()?;
    let args = data.args();
    let plan = policy::validate_arm(clock.unix_timestamp, &args, position)?;

    // Create the play account, funded with rent plus both keeper tips.
    let tips = data
        .tip_per_leg_lamports
        .checked_mul(2)
        .ok_or(TimeoutError::Overflow)?;
    let lamports = Rent::get()?
        .minimum_balance(PLAY_LEN)
        .checked_add(tips)
        .ok_or(TimeoutError::Overflow)?;
    let seeds = [
        Seed::from(PLAY_SEED),
        Seed::from(owner.key().as_ref()),
        Seed::from(play_id.as_ref()),
        Seed::from(play_bump.as_ref()),
    ];
    create_play_account(
        program_id,
        owner,
        play_ai,
        lamports,
        &[Signer::from(&seeds)],
    )?;

    let mut account_data = play_ai.try_borrow_mut_data()?;
    let play: &mut Play = bytemuck::try_from_bytes_mut(&mut account_data[..PLAY_LEN])
        .map_err(|_| TimeoutError::AccountMismatch)?;
    play.discriminator = PLAY_DISCRIMINATOR;
    play.version = PLAY_VERSION;
    play.bump = data.play_bump;
    play.delegate_bump = data.delegate_bump;
    play.status = PlayStatus::Armed as u8;
    play.side = plan.side as u8;
    play.trigger = data.trigger;
    play.flags = plan.flags;
    play.asset_id = asset_id;
    play.lead_secs = data.lead_secs;
    play.owner = *owner.key();
    play.trader_account = *trader_ai.key();
    play.orderbook = *orderbook_ai.key();
    play.play_id = data.play_id;
    play.position_at_arm = position;
    play.cut_base_lots = data.cut_base_lots;
    play.restore_base_lots = data.restore_base_lots;
    play.window_start = data.window_start;
    play.window_end = data.window_end;
    play.restore_deadline = plan.restore_deadline;
    play.cut_limit_ticks = data.cut_limit_ticks;
    play.restore_limit_ticks = data.restore_limit_ticks;
    play.tip_per_leg_lamports = data.tip_per_leg_lamports;
    play.attester = data.attester;

    sol_log_data(&[
        &[EVENT_ARMED],
        play_ai.key().as_ref(),
        &position.to_le_bytes(),
        &plan.restore_deadline.to_le_bytes(),
    ]);
    Ok(())
}

/// Create the play PDA, funded with `lamports`.
///
/// Anyone can send lamports to an address before it exists, and
/// `CreateAccount` refuses an address that holds any. So a play address that
/// already holds lamports, and is still an empty system account, is topped up
/// to `lamports`, allocated and assigned instead: a transfer cannot block
/// arming. Anything else, a live play included, still goes to `CreateAccount`,
/// which refuses it, so a play is never re-initialized.
fn create_play_account(
    program_id: &Pubkey,
    owner: &AccountInfo,
    play_ai: &AccountInfo,
    lamports: u64,
    signers: &[Signer],
) -> ProgramResult {
    let prefunded = play_ai.lamports() > 0
        && play_ai.is_owned_by(&SYSTEM_PROGRAM_ID)
        && play_ai.data_len() == 0;
    if !prefunded {
        return pinocchio_system::instructions::CreateAccount {
            from: owner,
            to: play_ai,
            lamports,
            space: PLAY_LEN as u64,
            owner: program_id,
        }
        .invoke_signed(signers);
    }
    let shortfall = lamports.saturating_sub(play_ai.lamports());
    if shortfall > 0 {
        pinocchio_system::instructions::Transfer {
            from: owner,
            to: play_ai,
            lamports: shortfall,
        }
        .invoke()?;
    }
    pinocchio_system::instructions::Allocate {
        account: play_ai,
        space: PLAY_LEN as u64,
    }
    .invoke_signed(signers)?;
    pinocchio_system::instructions::Assign {
        account: play_ai,
        owner: program_id,
    }
    .invoke_signed(signers)
}

// ---------------------------------------------------------------- crank

#[derive(Clone, Copy, PartialEq, Eq)]
enum Leg {
    Cut,
    Restore,
}

/// Accounts (shared by `Cut` and `Restore`):
/// 0. `[signer, writable]` keeper: pays the fee, receives the tip
/// 1. `[writable]` play
/// 2. `[]` delegate PDA (signs the Phoenix order through `invoke_signed`)
/// 3. `[]` attester: must sign when the leg is attested; otherwise any account
/// 4. `[]` Phoenix program
/// 5. `[]` Phoenix log authority
/// 6. `[writable]` Phoenix global configuration
/// 7. `[writable]` Phoenix permission PDA `["permission", owner, delegate]`
/// 8. `[writable]` Phoenix trader account
/// 9. `[writable]` Phoenix perp asset map
/// 10. `[writable]` Phoenix orderbook
/// 11. `[writable]` Phoenix spline collection
/// 12. onward: `[writable]` global trader index arenas, then active trader buffer arenas
fn crank(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    data: &CrankData,
    leg: Leg,
) -> ProgramResult {
    let gti_count = usize::from(data.global_trader_index_count);
    let atb_count = usize::from(data.active_trader_buffer_count);
    if gti_count == 0 || atb_count == 0 {
        return Err(TimeoutError::InvalidInstruction.into());
    }
    if accounts.len() != CRANK_FIXED_ACCOUNTS + gti_count + atb_count {
        return Err(ProgramError::NotEnoughAccountKeys);
    }
    let (fixed, arenas) = accounts.split_at(CRANK_FIXED_ACCOUNTS);
    let [
        keeper,
        play_ai,
        delegate,
        attester,
        phoenix_program,
        log_authority,
        global_config,
        permission,
        trader_ai,
        perp_asset_map,
        orderbook_ai,
        spline_collection,
    ] = fixed
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let (global_trader_index, active_trader_buffer) = arenas.split_at(gti_count);

    if !keeper.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if phoenix_program.key() != &PHOENIX_PROGRAM_ID {
        return Err(ProgramError::IncorrectProgramId);
    }
    if !play_ai.is_owned_by(program_id) {
        return Err(TimeoutError::AccountMismatch.into());
    }

    // Copy what we need, so no borrow of the play is held across the CPI.
    let play: Play =
        *load_play(&play_ai.try_borrow_data()?).ok_or(TimeoutError::AccountMismatch)?;
    if trader_ai.key() != &play.trader_account || orderbook_ai.key() != &play.orderbook {
        return Err(TimeoutError::AccountMismatch.into());
    }
    // The delegate is the Phoenix `trader_wallet` of the order and the key its
    // permission is checked against: it must be this play's own PDA, the only
    // delegate the program signs for. Refuse anything else before the CPI.
    let delegate_bump = [play.delegate_bump];
    let expected_delegate =
        create_program_address(&[DELEGATE_SEED, play_ai.key(), &delegate_bump], program_id)?;
    if delegate.key() != &expected_delegate {
        return Err(TimeoutError::AccountMismatch.into());
    }
    let side = play.side().ok_or(TimeoutError::AccountMismatch)?;

    let clock = Clock::get()?;
    let now = clock.unix_timestamp;
    let attester_key = attester.is_signer().then(|| attester.key());
    let before = read_position(trader_ai, play.asset_id)?;
    let (order_side, num_base_lots, owner_limit, flags) = match leg {
        Leg::Cut => {
            policy::check_cut_window(now, &play)?;
            policy::check_attester(&play, FLAG_CUT_NEEDS_ATTESTER, attester_key)?;
            (
                policy::cut_order_side(side),
                policy::plan_cut(&play, before)?,
                play.cut_limit_ticks,
                OrderFlags::ReduceOnly,
            )
        }
        Leg::Restore => {
            policy::check_restore_window(now, &play)?;
            policy::check_attester(&play, FLAG_RESTORE_NEEDS_ATTESTER, attester_key)?;
            (
                policy::restore_order_side(side),
                policy::plan_restore(&play, before)?,
                play.restore_limit_ticks,
                OrderFlags::None,
            )
        }
    };
    let price_limit = policy::effective_limit(order_side, owner_limit, data.keeper_limit_ticks);

    let order = PlaceMarketOrderDelegated {
        phoenix_program,
        log_authority,
        global_config,
        trader_wallet: delegate,
        permission_account: permission,
        trader_account: trader_ai,
        perp_asset_map,
        global_trader_index,
        active_trader_buffer,
        orderbook: orderbook_ai,
        spline_collection,
    };
    let args = PlaceMarketOrderArgs {
        side: match order_side {
            OrderSide::Bid => Side::Bid,
            OrderSide::Ask => Side::Ask,
        },
        price_in_ticks: Some(price_limit),
        num_base_lots,
        num_quote_lots: None,
        min_base_lots_to_fill: 0,
        min_quote_lots_to_fill: 0,
        self_trade_behavior: SelfTradeBehavior::CancelProvide,
        match_limit: None,
        client_order_id: u128::from(play.play_id) << 8 | leg as u128,
        last_valid_slot: None,
        order_flags: flags,
        cancel_existing: false,
    };
    let seeds = [
        Seed::from(DELEGATE_SEED),
        Seed::from(play_ai.key().as_ref()),
        Seed::from(delegate_bump.as_ref()),
    ];
    let mut scratch =
        CpiScratch::<MAX_CPI_ACCOUNTS, { PlaceMarketOrderDelegated::MAX_DATA_LEN }>::new(
            phoenix_program,
        );
    order.invoke_signed(args, &[Signer::from(&seeds)], &mut scratch)?;

    // Measure what actually filled from the trader account itself.
    let after = read_position(trader_ai, play.asset_id)?;
    {
        let mut account_data = play_ai.try_borrow_mut_data()?;
        let play = load_play_mut(&mut account_data).ok_or(TimeoutError::AccountMismatch)?;
        match leg {
            Leg::Cut => {
                play.removed_base_lots = policy::measure_reduction(side, before, after)?;
                play.position_before_cut = before;
                play.cut_ts = now;
                play.cut_slot = clock.slot;
                play.status = PlayStatus::Cut as u8;
            }
            Leg::Restore => {
                play.restored_base_lots =
                    policy::measure_restore(side, before, after, num_base_lots)?;
                play.restore_ts = now;
                play.restore_slot = clock.slot;
                play.status = PlayStatus::Restored as u8;
            }
        }
    }
    pay_tip(play_ai, keeper, play.tip_per_leg_lamports)?;

    sol_log_data(&[
        &[if leg == Leg::Cut {
            EVENT_CUT
        } else {
            EVENT_RESTORED
        }],
        play_ai.key().as_ref(),
        &before.to_le_bytes(),
        &after.to_le_bytes(),
        &price_limit.to_le_bytes(),
        &now.to_le_bytes(),
    ]);
    Ok(())
}

// ---------------------------------------------------------------- cancel / close

/// Accounts: 0. `[signer, writable]` owner, 1. `[writable]` play.
/// The client revokes the Phoenix permission (`SetPermission` with no bits)
/// in the same transaction.
fn cancel(program_id: &Pubkey, accounts: &[AccountInfo], payload: &[u8]) -> ProgramResult {
    let [owner, play_ai] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !payload.is_empty() {
        return Err(TimeoutError::InvalidInstruction.into());
    }
    if !owner.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let play_owner = owned_play_owner(program_id, play_ai)?;
    if owner.key() != &play_owner {
        return Err(TimeoutError::WrongAuthority.into());
    }
    close_into(play_ai, owner)
}

/// Accounts: 0. `[signer]` anyone, 1. `[writable]` play, 2. `[writable]` owner.
fn close(program_id: &Pubkey, accounts: &[AccountInfo], payload: &[u8]) -> ProgramResult {
    let [caller, play_ai, owner] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !payload.is_empty() {
        return Err(TimeoutError::InvalidInstruction.into());
    }
    if !caller.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let play_owner = owned_play_owner(program_id, play_ai)?;
    if owner.key() != &play_owner {
        return Err(TimeoutError::AccountMismatch.into());
    }
    {
        let data = play_ai.try_borrow_data()?;
        let play = load_play(&data).ok_or(TimeoutError::AccountMismatch)?;
        policy::check_closable(Clock::get()?.unix_timestamp, play)?;
    }
    close_into(play_ai, owner)
}

fn owned_play_owner(program_id: &Pubkey, play_ai: &AccountInfo) -> Result<Pubkey, ProgramError> {
    if !play_ai.is_owned_by(program_id) {
        return Err(TimeoutError::AccountMismatch.into());
    }
    let data = play_ai.try_borrow_data()?;
    let play = load_play(&data).ok_or(TimeoutError::AccountMismatch)?;
    Ok(play.owner)
}

fn close_into(play_ai: &AccountInfo, recipient: &AccountInfo) -> ProgramResult {
    sol_log_data(&[&[EVENT_CLOSED], play_ai.key().as_ref()]);
    let lamports = play_ai.lamports();
    *recipient.try_borrow_mut_lamports()? = recipient
        .lamports()
        .checked_add(lamports)
        .ok_or(TimeoutError::Overflow)?;
    *play_ai.try_borrow_mut_lamports()? = 0;
    play_ai.close()
}

fn pay_tip(play_ai: &AccountInfo, keeper: &AccountInfo, tip: u64) -> ProgramResult {
    if tip == 0 {
        return Ok(());
    }
    let floor = Rent::get()?.minimum_balance(PLAY_LEN);
    let available = play_ai.lamports().saturating_sub(floor);
    if available < tip {
        return Err(TimeoutError::InsufficientTip.into());
    }
    *play_ai.try_borrow_mut_lamports()? = play_ai.lamports() - tip;
    *keeper.try_borrow_mut_lamports()? = keeper
        .lamports()
        .checked_add(tip)
        .ok_or(TimeoutError::Overflow)?;
    Ok(())
}

// ---------------------------------------------------------------- guard

/// Path B guard. Accounts: 0. `[]` Phoenix trader account.
/// Placed before a pre-signed Phoenix order (after `AdvanceNonceAccount`), it
/// fails the whole transaction unless the clock and the position match.
fn guard(accounts: &[AccountInfo], data: &GuardData) -> ProgramResult {
    let [trader_ai] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let side = PositionSide::from_u8(data.side).ok_or(TimeoutError::InvalidInstruction)?;
    let current = read_position(trader_ai, data.asset_id)?;
    policy::check_guard(
        Clock::get()?.unix_timestamp,
        data.not_before,
        data.not_after,
        side,
        data.min_abs_base_lots,
        data.max_abs_base_lots,
        current,
    )?;
    Ok(())
}

// ---------------------------------------------------------------- Phoenix reads

/// Signed base lots of `asset_id` in a Phoenix trader account (0 if none).
#[cfg(not(feature = "stub-venue"))]
fn read_position(trader_ai: &AccountInfo, asset_id: u32) -> Result<i64, ProgramError> {
    if !trader_ai.is_owned_by(&PHOENIX_PROGRAM_ID) {
        return Err(TimeoutError::AccountMismatch.into());
    }
    let data = trader_ai.try_borrow_data()?;
    let trader =
        Trader::try_from_account_bytes(&data).map_err(|_| TimeoutError::AccountMismatch)?;
    let position = trader
        .positions()
        .find(|(id, _)| *id == u64::from(asset_id))
        .map(|(_, position)| position.base_lot_position().as_inner())
        .unwrap_or(0);
    Ok(position)
}

#[cfg(not(feature = "stub-venue"))]
fn check_trader_authority(trader_ai: &AccountInfo, owner: &Pubkey) -> ProgramResult {
    if !trader_ai.is_owned_by(&PHOENIX_PROGRAM_ID) {
        return Err(TimeoutError::AccountMismatch.into());
    }
    let data = trader_ai.try_borrow_data()?;
    let header =
        TraderHeader::try_from_account_bytes(&data).map_err(|_| TimeoutError::AccountMismatch)?;
    if &header.authority != owner {
        return Err(TimeoutError::WrongAuthority.into());
    }
    Ok(())
}

/// Stub venue trader account: `stubtrdr`, authority, asset id, position.
#[cfg(feature = "stub-venue")]
const STUB_TRADER_DISCRIMINATOR: [u8; 8] = *b"stubtrdr";

#[cfg(feature = "stub-venue")]
fn stub_trader_bytes(trader_ai: &AccountInfo) -> Result<[u8; 56], ProgramError> {
    if !trader_ai.is_owned_by(&PHOENIX_PROGRAM_ID) {
        return Err(TimeoutError::AccountMismatch.into());
    }
    let data = trader_ai.try_borrow_data()?;
    if data.get(..8) != Some(&STUB_TRADER_DISCRIMINATOR[..]) {
        return Err(TimeoutError::AccountMismatch.into());
    }
    data.get(..56)
        .and_then(|b| b.try_into().ok())
        .ok_or_else(|| TimeoutError::AccountMismatch.into())
}

#[cfg(feature = "stub-venue")]
fn read_position(trader_ai: &AccountInfo, asset_id: u32) -> Result<i64, ProgramError> {
    let b = stub_trader_bytes(trader_ai)?;
    let held = u32::from_le_bytes(b[40..44].try_into().unwrap());
    if held != asset_id {
        return Ok(0);
    }
    Ok(i64::from_le_bytes(b[48..56].try_into().unwrap()))
}

#[cfg(feature = "stub-venue")]
fn check_trader_authority(trader_ai: &AccountInfo, owner: &Pubkey) -> ProgramResult {
    let b = stub_trader_bytes(trader_ai)?;
    if &b[8..40] != owner.as_ref() {
        return Err(TimeoutError::WrongAuthority.into());
    }
    Ok(())
}

/// Orderbook header layout prefix: discriminant (8), status and decimals (8),
/// sequence number (16), then `asset_id: u32`.
const ORDERBOOK_ASSET_ID_OFFSET: usize = 32;

fn read_orderbook_asset_id(orderbook_ai: &AccountInfo) -> Result<u32, ProgramError> {
    if !orderbook_ai.is_owned_by(&PHOENIX_PROGRAM_ID) {
        return Err(TimeoutError::AccountMismatch.into());
    }
    let data = orderbook_ai.try_borrow_data()?;
    if data.get(..8) != Some(&ORDERBOOK_DISCRIMINANT[..]) {
        return Err(TimeoutError::AccountMismatch.into());
    }
    let bytes: [u8; 4] = data
        .get(ORDERBOOK_ASSET_ID_OFFSET..ORDERBOOK_ASSET_ID_OFFSET + 4)
        .and_then(|b| b.try_into().ok())
        .ok_or(TimeoutError::AccountMismatch)?;
    Ok(u32::from_le_bytes(bytes))
}

const ORDERBOOK_DISCRIMINANT: [u8; 8] =
    phoenix_rise::accounts::PhoenixAccount::Orderbook.discriminant();
