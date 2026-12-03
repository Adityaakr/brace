//! Brace stub venue: a devnet stand-in for Phoenix Eternal, for rehearsing
//! Timeout's deploy, permission, keeper and app wiring on a public network.
//! Phoenix has no devnet; this is a test venue, not an exchange.
//!
//! It speaks the four Phoenix instructions Timeout uses, with Phoenix's
//! discriminators, PDA seeds and account order:
//!
//! - `CreatePermission` / `SetPermission`: the same 168-byte permission
//!   account at `["permission", authority, delegate]`, with the position
//!   authority bit, expiry and signer-action budget enforced like Phoenix.
//! - `PlaceMarketOrderDelegated` (Timeout's CPI) and `PlaceMarketOrder`
//!   (path B, user-signed): IOC orders against one mark price. An order fills
//!   in full if its limit allows the mark, else not at all; reduce-only orders
//!   never cross zero.
//!
//! Plus stub-only setup: create a market (orderbook PDA with Phoenix's
//! orderbook discriminator and asset id at byte 32), create a one-position
//! trader account, set a position, move the mark.

use phoenix_rise::accounts::PhoenixAccount;
use phoenix_rise::ix::discriminants::PhoenixInstruction;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::{Pubkey, find_program_address};
use pinocchio::sysvars::{Sysvar, clock::Clock, rent::Rent};
use pinocchio::{ProgramResult, msg};

pinocchio_pubkey::declare_id!("StbhWC6a2vfDiTssZE3pnFW8jtcfeL6qWwKKeGSQLV6");

#[cfg(not(feature = "no-entrypoint"))]
pinocchio::entrypoint!(process);

pub const POSITION_AUTHORITY: u64 = 1 << 13;

/// Trader account: `stubtrdr`, authority, asset id, pad, position, sub, bump.
pub const TRADER_DISCRIMINATOR: [u8; 8] = *b"stubtrdr";
pub const TRADER_LEN: usize = 64;
/// Permission account, Phoenix layout (168 bytes).
pub const PERMISSION_DISCRIMINATOR: [u8; 8] = *b"stubperm";
pub const PERMISSION_LEN: usize = 168;
/// Orderbook: Phoenix's orderbook discriminator, asset id at 32, mark at 40.
pub const ORDERBOOK_LEN: usize = 64;

/// Stub-only setup instructions.
pub const IX_INIT_MARKET: [u8; 8] = *b"stubmkt0";
pub const IX_SET_MARK: [u8; 8] = *b"stubmark";
pub const IX_INIT_TRADER: [u8; 8] = *b"stubtrd0";
pub const IX_SET_POSITION: [u8; 8] = *b"stubposn";

#[repr(u32)]
pub enum StubError {
    BadInstruction = 1,
    BadAccount = 2,
    NotPermitted = 3,
    Expired = 4,
    NoActionsLeft = 5,
}

impl From<StubError> for ProgramError {
    fn from(e: StubError) -> Self {
        ProgramError::Custom(e as u32)
    }
}

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (disc, rest) = data.split_at_checked(8).ok_or(StubError::BadInstruction)?;
    let disc: [u8; 8] = disc.try_into().unwrap();
    if disc == PhoenixInstruction::CreatePermission.discriminant() {
        create_permission(program_id, accounts)
    } else if disc == PhoenixInstruction::SetPermission.discriminant() {
        set_permission(program_id, accounts, rest)
    } else if disc == PhoenixInstruction::PlaceMarketOrderDelegated.discriminant() {
        market_order(program_id, accounts, rest, true)
    } else if disc == PhoenixInstruction::PlaceMarketOrder.discriminant() {
        market_order(program_id, accounts, rest, false)
    } else if disc == IX_INIT_MARKET {
        init_market(program_id, accounts, rest)
    } else if disc == IX_SET_MARK {
        set_mark(program_id, accounts, rest)
    } else if disc == IX_INIT_TRADER {
        init_trader(program_id, accounts, rest)
    } else if disc == IX_SET_POSITION {
        set_position(program_id, accounts, rest)
    } else {
        Err(StubError::BadInstruction.into())
    }
}

// ------------------------------------------------------------------ helpers

fn u32_at(b: &[u8], o: usize) -> Result<u32, ProgramError> {
    Ok(u32::from_le_bytes(
        b.get(o..o + 4)
            .ok_or(StubError::BadInstruction)?
            .try_into()
            .unwrap(),
    ))
}
fn u64_at(b: &[u8], o: usize) -> Result<u64, ProgramError> {
    Ok(u64::from_le_bytes(
        b.get(o..o + 8)
            .ok_or(StubError::BadInstruction)?
            .try_into()
            .unwrap(),
    ))
}
fn i64_at(b: &[u8], o: usize) -> Result<i64, ProgramError> {
    Ok(i64::from_le_bytes(
        b.get(o..o + 8)
            .ok_or(StubError::BadInstruction)?
            .try_into()
            .unwrap(),
    ))
}

/// Create a program-owned PDA account funded for rent by `payer`.
fn create_pda(
    program_id: &Pubkey,
    payer: &AccountInfo,
    account: &AccountInfo,
    space: usize,
    seeds: &[&[u8]],
) -> Result<(), ProgramError> {
    let (expected, bump) = find_program_address(seeds, program_id);
    if account.key() != &expected {
        return Err(StubError::BadAccount.into());
    }
    let bump = [bump];
    let mut signer_seeds: Vec<Seed> = seeds.iter().map(|s| Seed::from(*s)).collect();
    signer_seeds.push(Seed::from(&bump[..]));
    pinocchio_system::instructions::CreateAccount {
        from: payer,
        to: account,
        lamports: Rent::get()?.minimum_balance(space),
        space: space as u64,
        owner: program_id,
    }
    .invoke_signed(&[Signer::from(&signer_seeds[..])])
}

fn check_owned(program_id: &Pubkey, a: &AccountInfo) -> ProgramResult {
    if !a.is_owned_by(program_id) {
        return Err(StubError::BadAccount.into());
    }
    Ok(())
}

// ------------------------------------------------------------------ permissions

/// Accounts: program, log authority, payer (s, w), permission (w), authority, delegate, system.
fn create_permission(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [
        _program,
        _log,
        payer,
        permission,
        authority,
        delegate,
        _system,
        ..,
    ] = accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !payer.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    create_pda(
        program_id,
        payer,
        permission,
        PERMISSION_LEN,
        &[b"permission", authority.key(), delegate.key()],
    )?;
    let mut d = permission.try_borrow_mut_data()?;
    d[..8].copy_from_slice(&PERMISSION_DISCRIMINATOR);
    d[8..40].copy_from_slice(authority.key());
    d[40..72].copy_from_slice(delegate.key());
    Ok(())
}

/// Accounts: program, log authority, permission (w), authority (s), delegate.
/// Data: borsh `{ permission: u64, expires_at: Option<i64>, allowed_signer_actions: Option<i64> }`.
fn set_permission(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [_program, _log, permission, authority, delegate, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !authority.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    check_owned(program_id, permission)?;
    let bits = u64_at(data, 0)?;
    let mut o = 8;
    let mut opt = || -> Result<i64, ProgramError> {
        let tag = *data.get(o).ok_or(StubError::BadInstruction)?;
        o += 1;
        if tag == 0 {
            return Ok(0);
        }
        let v = i64_at(data, o)?;
        o += 8;
        Ok(v)
    };
    let expires = opt()?;
    let actions = opt()?;
    let mut d = permission.try_borrow_mut_data()?;
    if &d[8..40] != authority.key().as_ref() || &d[40..72] != delegate.key().as_ref() {
        return Err(StubError::BadAccount.into());
    }
    d[80..88].copy_from_slice(&bits.to_le_bytes());
    d[88..96].copy_from_slice(&expires.to_le_bytes());
    d[96..104].copy_from_slice(&actions.to_le_bytes());
    Ok(())
}

/// Phoenix's rule: position authority bit, not expired, actions left (0 = unlimited).
fn spend_permission(
    program_id: &Pubkey,
    permission: &AccountInfo,
    authority: &[u8],
    delegate: &AccountInfo,
) -> ProgramResult {
    if !delegate.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    check_owned(program_id, permission)?;
    let mut d = permission.try_borrow_mut_data()?;
    if &d[8..40] != authority || &d[40..72] != delegate.key().as_ref() {
        return Err(StubError::BadAccount.into());
    }
    if u64_at(&d, 80)? & POSITION_AUTHORITY == 0 {
        return Err(StubError::NotPermitted.into());
    }
    let expires = i64_at(&d, 88)?;
    if expires != 0 && Clock::get()?.unix_timestamp > expires {
        return Err(StubError::Expired.into());
    }
    let actions = i64_at(&d, 96)?;
    if actions < 0 {
        return Err(StubError::NoActionsLeft.into());
    }
    if actions > 0 {
        let left = actions - 1;
        d[96..104].copy_from_slice(&(if left == 0 { -1 } else { left }).to_le_bytes());
    }
    Ok(())
}

// ------------------------------------------------------------------ orders

/// Accounts (Phoenix order): program, log, global config, signer, [permission
/// if delegated], trader account, perp asset map, arenas..., orderbook, spline.
/// Data: Phoenix IOC packet (tag 2, side, Option price, base lots, ...flags).
fn market_order(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    data: &[u8],
    delegated: bool,
) -> ProgramResult {
    let fixed = if delegated { 6 } else { 5 };
    if accounts.len() < fixed + 3 {
        return Err(ProgramError::NotEnoughAccountKeys);
    }
    let signer = &accounts[3];
    let trader = &accounts[if delegated { 5 } else { 4 }];
    let orderbook = &accounts[accounts.len() - 2];
    check_owned(program_id, trader)?;
    check_owned(program_id, orderbook)?;

    // Parse the IOC packet.
    if data.first() != Some(&2) {
        return Err(StubError::BadInstruction.into());
    }
    let side = *data.get(1).ok_or(StubError::BadInstruction)?; // 0 bid, 1 ask
    let mut o = 2;
    let price = if *data.get(o).ok_or(StubError::BadInstruction)? == 1 {
        o += 9;
        Some(u64_at(data, o - 8)?)
    } else {
        o += 1;
        None
    };
    let lots = u64_at(data, o)?;
    // Skip: Option<u64> quote lots, min base, min quote, stb, Option match limit,
    // u128 client id, Option last valid slot; then flags.
    o += 8;
    o += if data.get(o) == Some(&1) { 9 } else { 1 };
    o += 16 + 1;
    o += if data.get(o) == Some(&1) { 9 } else { 1 };
    o += 16;
    o += if data.get(o) == Some(&1) { 9 } else { 1 };
    let flags = *data.get(o).ok_or(StubError::BadInstruction)?;
    let reduce_only = flags & 128 != 0;

    let authority: [u8; 32] = {
        let t = trader.try_borrow_data()?;
        if t.get(..8) != Some(&TRADER_DISCRIMINATOR[..]) {
            return Err(StubError::BadAccount.into());
        }
        t[8..40].try_into().unwrap()
    };
    if delegated {
        spend_permission(program_id, &accounts[4], &authority, signer)?;
    } else if !signer.is_signer() || signer.key().as_ref() != authority {
        return Err(ProgramError::MissingRequiredSignature);
    }

    let mark = u64_at(&orderbook.try_borrow_data()?, 40)?;
    let crosses = match (side, price) {
        (_, None) => true,
        (0, Some(limit)) => limit >= mark,
        (_, Some(limit)) => limit <= mark,
    };
    let mut t = trader.try_borrow_mut_data()?;
    let position = i64_at(&t, 48)?;
    let mut fill = if crosses { lots as i64 } else { 0 };
    if reduce_only {
        // Never grow or flip: bids only shrink shorts, asks only shrink longs.
        fill = match side {
            0 if position < 0 => fill.min(-position),
            1 if position > 0 => fill.min(position),
            _ => 0,
        };
    }
    let next = if side == 0 {
        position + fill
    } else {
        position - fill
    };
    t[48..56].copy_from_slice(&next.to_le_bytes());
    msg!("stub fill");
    Ok(())
}

// ------------------------------------------------------------------ setup

/// Accounts: payer (s, w), orderbook PDA `["orderbook", asset_id]` (w), system.
/// Data: asset id u32, mark price ticks u64.
fn init_market(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [payer, orderbook, _system, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let asset = u32_at(data, 0)?;
    let mark = u64_at(data, 4)?;
    create_pda(
        program_id,
        payer,
        orderbook,
        ORDERBOOK_LEN,
        &[b"orderbook", &asset.to_le_bytes()],
    )?;
    let mut d = orderbook.try_borrow_mut_data()?;
    d[..8].copy_from_slice(&PhoenixAccount::Orderbook.discriminant());
    d[32..36].copy_from_slice(&asset.to_le_bytes());
    d[40..48].copy_from_slice(&mark.to_le_bytes());
    Ok(())
}

/// Accounts: orderbook (w), signer. Data: mark price ticks u64. Test venue:
/// anyone may move the mark.
fn set_mark(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [orderbook, signer, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !signer.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    check_owned(program_id, orderbook)?;
    orderbook.try_borrow_mut_data()?[40..48].copy_from_slice(&u64_at(data, 0)?.to_le_bytes());
    Ok(())
}

/// Accounts: authority (s, w), trader PDA `["trader", authority, [0, sub]]` (w), system.
/// Data: subaccount u8, asset id u32.
fn init_trader(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [authority, trader, _system, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !authority.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let sub = *data.first().ok_or(StubError::BadInstruction)?;
    let asset = u32_at(data, 1)?;
    create_pda(
        program_id,
        authority,
        trader,
        TRADER_LEN,
        &[b"trader", authority.key(), &[0, sub]],
    )?;
    let mut d = trader.try_borrow_mut_data()?;
    d[..8].copy_from_slice(&TRADER_DISCRIMINATOR);
    d[8..40].copy_from_slice(authority.key());
    d[40..44].copy_from_slice(&asset.to_le_bytes());
    d[56] = sub;
    Ok(())
}

/// Accounts: authority (s), trader (w). Data: position base lots i64.
/// Stands in for "open a position in the Phoenix app".
fn set_position(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [authority, trader, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !authority.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    check_owned(program_id, trader)?;
    let mut d = trader.try_borrow_mut_data()?;
    if &d[8..40] != authority.key().as_ref() {
        return Err(StubError::BadAccount.into());
    }
    d[48..56].copy_from_slice(&i64_at(data, 0)?.to_le_bytes());
    Ok(())
}
