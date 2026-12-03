//! Golden fixtures shared with the TypeScript client (`lib/timeout`).
//!
//! The Rust side (this program's encoders, Phoenix's Rust SDK, Solana's PDA
//! derivation) is the source of truth. This test renders the bytes it
//! produces into `lib/timeout/__fixtures__/golden.json`; the vitest suite
//! checks the TypeScript encoders produce the same bytes.
//!
//! `BLESS=1 cargo test --test golden` rewrites the file; without it the test
//! fails if the checked-in file is stale.

use std::fmt::Write as _;
use std::path::PathBuf;

use borsh::{BorshSerialize, to_vec};
use brace_timeout::instruction::{ArmData, CrankData, GuardData, Tag, encode};
use brace_timeout::state::{PLAY_DISCRIMINATOR, PLAY_LEN, Play, PlayStatus};
use bytemuck::Zeroable;
use phoenix_rise::ix::constants::{PHOENIX_PROGRAM_ID, compute_discriminant};
use phoenix_rise::ix::market_order::{MarketOrderParams, create_place_market_order_ix};
use phoenix_rise::ix::types::{OrderFlags, SelfTradeBehavior, Side};
use solana_pubkey::Pubkey;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().fold(String::new(), |mut s, b| {
        let _ = write!(s, "{b:02x}");
        s
    })
}

fn key(seed: u8) -> Pubkey {
    Pubkey::new_from_array([seed; 32])
}

#[test]
fn golden_fixtures_match() {
    let program = Pubkey::new_from_array(brace_timeout::ID);
    let phoenix = *PHOENIX_PROGRAM_ID;
    let owner = Pubkey::from_str_const("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
    let play_id: u64 = 0x0102_0304_0506_0708;
    let (play, play_bump) =
        Pubkey::find_program_address(&[b"play", owner.as_ref(), &play_id.to_le_bytes()], &program);
    let (delegate, delegate_bump) =
        Pubkey::find_program_address(&[b"delegate", play.as_ref()], &program);
    let (permission, _) = Pubkey::find_program_address(
        &[b"permission", owner.as_ref(), delegate.as_ref()],
        &phoenix,
    );

    let arm = ArmData {
        play_id,
        cut_base_lots: 1_500,
        restore_base_lots: 1_200,
        window_start: 1_796_380_200,
        window_end: 1_796_385_600,
        cut_limit_ticks: 140_000,
        restore_limit_ticks: 160_000,
        tip_per_leg_lamports: 25_000,
        lead_secs: 300,
        restore_grace_secs: 1_800,
        attester: key(9).to_bytes(),
        trigger: 2,
        play_bump,
        delegate_bump,
        _pad: [0; 5],
    };
    let crank = CrankData {
        keeper_limit_ticks: 141_000,
        global_trader_index_count: 1,
        active_trader_buffer_count: 2,
        _pad: [0; 6],
    };
    let guard = GuardData {
        not_before: 1_796_380_200,
        not_after: 1_796_385_600,
        min_abs_base_lots: 2_000,
        max_abs_base_lots: 2_500,
        asset_id: 2,
        side: 1,
        _pad: [0; 3],
    };

    #[derive(BorshSerialize)]
    struct SetPermissionData {
        permission: u64,
        expires_at_timestamp: Option<i64>,
        allowed_signer_actions: Option<i64>,
    }
    let mut set_permission = compute_discriminant("global:set_permission").to_vec();
    set_permission.extend(
        to_vec(&SetPermissionData {
            permission: 1 << 13,
            expires_at_timestamp: Some(1_796_387_400),
            allowed_signer_actions: Some(2),
        })
        .unwrap(),
    );
    let mut revoke_permission = compute_discriminant("global:set_permission").to_vec();
    revoke_permission.extend(
        to_vec(&SetPermissionData {
            permission: 0,
            expires_at_timestamp: None,
            allowed_signer_actions: None,
        })
        .unwrap(),
    );

    let order = create_place_market_order_ix(
        MarketOrderParams::builder()
            .trader(owner)
            .trader_account(key(3))
            .perp_asset_map(key(4))
            .orderbook(key(5))
            .spline_collection(key(6))
            .global_trader_index(vec![key(7)])
            .active_trader_buffer(vec![key(8), key(10)])
            .side(Side::Ask)
            .price_in_ticks(140_000)
            .num_base_lots(1_500)
            .min_base_lots_to_fill(0)
            .min_quote_lots_to_fill(0)
            .self_trade_behavior(SelfTradeBehavior::CancelProvide)
            .client_order_id(77)
            .order_flags(OrderFlags::ReduceOnly)
            .build()
            .unwrap(),
    )
    .unwrap();
    let order: solana_instruction::Instruction = order.into();
    let order_accounts: Vec<String> = order
        .accounts
        .iter()
        .map(|m| {
            format!(
                "{}:{}{}",
                m.pubkey,
                u8::from(m.is_signer),
                u8::from(m.is_writable)
            )
        })
        .collect();

    let mut account = Play::zeroed();
    account.discriminator = PLAY_DISCRIMINATOR;
    account.version = 1;
    account.bump = play_bump;
    account.delegate_bump = delegate_bump;
    account.status = PlayStatus::Cut as u8;
    account.side = 1;
    account.trigger = 2;
    account.flags = 2;
    account.asset_id = 2;
    account.lead_secs = 300;
    account.owner = owner.to_bytes();
    account.trader_account = key(3).to_bytes();
    account.orderbook = key(5).to_bytes();
    account.play_id = play_id;
    account.position_at_arm = -2_000;
    account.cut_base_lots = 1_500;
    account.restore_base_lots = 1_200;
    account.window_start = arm.window_start;
    account.window_end = arm.window_end;
    account.restore_deadline = arm.window_end + 1_800;
    account.cut_limit_ticks = 160_000;
    account.restore_limit_ticks = 140_000;
    account.tip_per_leg_lamports = 25_000;
    account.position_before_cut = -2_000;
    account.removed_base_lots = 1_500;
    account.cut_ts = arm.window_start - 300;
    account.cut_slot = 123_456_789;
    account.attester = key(9).to_bytes();

    let json = format!(
        r#"{{
  "programId": "{program}",
  "phoenixProgramId": "{phoenix}",
  "owner": "{owner}",
  "playId": "{play_id}",
  "play": "{play}",
  "playBump": {play_bump},
  "delegate": "{delegate}",
  "delegateBump": {delegate_bump},
  "permission": "{permission}",
  "attester": "{attester}",
  "armData": "{arm}",
  "cutData": "{cut}",
  "restoreData": "{restore}",
  "guardData": "{guard}",
  "createPermissionData": "{create}",
  "setPermissionData": "{set}",
  "revokePermissionData": "{revoke}",
  "marketOrderData": "{order_data}",
  "marketOrderAccounts": [{order_accounts}],
  "playAccountLen": {play_len},
  "playAccount": "{account}"
}}
"#,
        attester = key(9),
        arm = hex(&encode(Tag::Arm, &arm)),
        cut = hex(&encode(Tag::Cut, &crank)),
        restore = hex(&encode(Tag::Restore, &crank)),
        guard = hex(&encode(Tag::Guard, &guard)),
        create = hex(&compute_discriminant("global:create_permission")),
        set = hex(&set_permission),
        revoke = hex(&revoke_permission),
        order_data = hex(&order.data),
        order_accounts = order_accounts
            .iter()
            .map(|a| format!("\"{a}\""))
            .collect::<Vec<_>>()
            .join(", "),
        play_len = PLAY_LEN,
        account = hex(bytemuck::bytes_of(&account)),
    );

    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../lib/timeout/__fixtures__/golden.json");
    if std::env::var("BLESS").as_deref() == Ok("1") {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &json).unwrap();
        return;
    }
    let current = std::fs::read_to_string(&path).unwrap_or_default();
    assert_eq!(
        current, json,
        "golden fixture is stale; run `BLESS=1 cargo test --test golden`"
    );
}
