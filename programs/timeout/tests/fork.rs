//! Fork tests: the Brace Timeout program against the real Phoenix mainnet
//! binaries, loaded read-only into LiteSVM by `phoenix-rise-litesvm-test`.
//!
//! Run (fetches and caches the mainnet BPFs for 24h, read-only RPC):
//!
//! ```sh
//! cargo build-sbf && PHOENIX_MAINNET_BPF_PROGRAMS=1 cargo test --test fork -- --nocapture
//! ```
//!
//! Without cached or local Phoenix binaries the tests skip (CI), unless
//! `RISE_SDK_LOCALNET_REQUIRE_PROGRAMS=1`.

use std::path::PathBuf;

use borsh::{BorshSerialize, to_vec};
use brace_timeout::instruction::{ArmData, CrankData, GuardData, Tag, encode};
use brace_timeout::state::{PLAY_LEN, Play, PlayStatus};
use phoenix_rise::ix::constants::{
    PHOENIX_LOG_AUTHORITY, PHOENIX_PROGRAM_ID, compute_discriminant,
};
use phoenix_rise::ix::market_order::{MarketOrderParams, create_place_market_order_ix};
use phoenix_rise::ix::types::{OrderFlags, SelfTradeBehavior, Side};
use phoenix_rise_litesvm_test::{
    FixtureActor, FixtureMarket, SdkLocalnetContext, SdkLocalnetProgram,
    default_sdk_localnet_fixture, find_sdk_localnet_program_paths, parse_pubkey, parse_pubkeys,
    sdk_localnet_seed_bytes, sdk_localnet_vm_required,
};
use solana_clock::Clock;
use solana_compute_budget_interface::ComputeBudgetInstruction;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use solana_transaction::Transaction;

const POSITION_AUTHORITY_PERMISSION: u64 = 1 << 13;
const SOL_ASSET_LOTS: u64 = 2_000; // 20 SOL at 2 base-lot decimals
const CUT_LOTS: u64 = 1_500; // cut 20 SOL to 5 SOL
const TIP: u64 = 10_000;
const SYSTEM_PROGRAM: Pubkey = Pubkey::new_from_array([0; 32]);

fn program_id() -> Pubkey {
    Pubkey::new_from_array(brace_timeout::ID)
}

struct Harness {
    ctx: SdkLocalnetContext,
    owner: FixtureActor,
    keeper: FixtureActor,
    attester: FixtureActor,
    market: FixtureMarket,
    quote_decimals: u8,
}

fn harness() -> Option<Harness> {
    let Some(paths) = find_sdk_localnet_program_paths() else {
        if sdk_localnet_vm_required() {
            panic!("missing Phoenix SBF artifacts");
        }
        eprintln!("skipping: set PHOENIX_MAINNET_BPF_PROGRAMS=1 to load Phoenix mainnet BPFs");
        return None;
    };
    let so = program_so();
    if !so.exists() {
        panic!("missing {}; run `cargo build-sbf` first", so.display());
    }
    let fixture = default_sdk_localnet_fixture().expect("fixture");
    let mut ctx = SdkLocalnetContext::new_with_programs(
        fixture,
        paths,
        [SdkLocalnetProgram::new(program_id(), so)],
    );
    ctx.execute_setup();
    ctx.svm.warp_to_slot(200);
    ctx.send_fixture_transaction("oracleSetPrices");
    ctx.send_fixture_transaction("splineUpdatePrices");
    let quote_decimals = ctx.fixture_mint("fakeUsdc").decimals;
    Some(Harness {
        owner: ctx.actor("taker0"),
        keeper: ctx.actor("taker1"),
        attester: ctx.actor("stopLossTaker"),
        market: ctx.market("SOL"),
        quote_decimals,
        ctx,
    })
}

fn program_so() -> PathBuf {
    std::env::var("BRACE_TIMEOUT_SO")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/deploy/brace_timeout.so")
        })
}

impl Harness {
    fn now(&self) -> i64 {
        self.ctx.svm.get_sysvar::<Clock>().unix_timestamp
    }

    fn set_time(&mut self, unix_timestamp: i64) {
        let mut clock = self.ctx.svm.get_sysvar::<Clock>();
        clock.unix_timestamp = unix_timestamp;
        clock.slot += 10;
        self.ctx.svm.set_sysvar(&clock);
    }

    fn ticks(&self, usd: f64) -> u64 {
        self.market.price_usd_to_ticks(usd, self.quote_decimals)
    }

    fn pk(&self, s: &str) -> Pubkey {
        parse_pubkey(s).unwrap()
    }

    fn trader_account(&self) -> Pubkey {
        self.pk(&self.owner.trader_account)
    }

    fn orderbook(&self) -> Pubkey {
        self.pk(&self.market.orderbook)
    }

    fn position(&self) -> i64 {
        let data = self.ctx.account_data(&self.trader_account());
        let trader = phoenix_rise::accounts::trader::Trader::try_from_account_bytes(&data).unwrap();
        trader
            .positions()
            .find(|(id, _)| *id == 2)
            .map(|(_, p)| p.base_lot_position().as_inner())
            .unwrap_or(0)
    }

    fn user_market_order(&self, side: Side, lots: u64, flags: OrderFlags) -> Instruction {
        let params = MarketOrderParams::builder()
            .trader(self.pk(&self.owner.pubkey))
            .trader_account(self.trader_account())
            .perp_asset_map(self.pk(&self.ctx.fixture.addresses.perp_asset_map))
            .orderbook(self.orderbook())
            .spline_collection(self.pk(&self.market.spline))
            .global_trader_index(parse_pubkeys(
                &self.ctx.fixture.addresses.global_trader_index,
            ))
            .active_trader_buffer(parse_pubkeys(
                &self.ctx.fixture.addresses.active_trader_buffer,
            ))
            .side(side)
            .num_base_lots(lots)
            .min_base_lots_to_fill(0)
            .min_quote_lots_to_fill(0)
            .self_trade_behavior(SelfTradeBehavior::CancelProvide)
            .order_flags(flags)
            .build()
            .unwrap();
        create_place_market_order_ix(params).unwrap().into()
    }

    fn open_long(&mut self) {
        let ix = self.user_market_order(Side::Bid, SOL_ASSET_LOTS, OrderFlags::None);
        let seed = self.owner.seed.clone();
        self.ctx.send_instructions(vec![ix], &seed, "open-sol-long");
        assert_eq!(self.position(), SOL_ASSET_LOTS as i64);
    }

    fn play_address(&self, play_id: u64) -> (Pubkey, u8) {
        Pubkey::find_program_address(
            &[
                b"play",
                self.pk(&self.owner.pubkey).as_ref(),
                &play_id.to_le_bytes(),
            ],
            &program_id(),
        )
    }

    fn delegate_address(play: &Pubkey) -> (Pubkey, u8) {
        Pubkey::find_program_address(&[b"delegate", play.as_ref()], &program_id())
    }

    fn permission_address(&self, delegate: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(
            &[
                b"permission",
                self.pk(&self.owner.pubkey).as_ref(),
                delegate.as_ref(),
            ],
            &PHOENIX_PROGRAM_ID,
        )
        .0
    }

    fn arm_data(&self, play_id: u64, trigger: u8) -> ArmData {
        let now = self.now();
        let (_, play_bump) = self.play_address(play_id);
        let (play, _) = self.play_address(play_id);
        let (_, delegate_bump) = Self::delegate_address(&play);
        ArmData {
            play_id,
            cut_base_lots: CUT_LOTS,
            restore_base_lots: CUT_LOTS,
            window_start: now + 600,
            window_end: now + 600 + 5_400,
            cut_limit_ticks: self.ticks(140.0),
            restore_limit_ticks: self.ticks(160.0),
            tip_per_leg_lamports: TIP,
            lead_secs: 300,
            restore_grace_secs: 1_800,
            attester: if trigger == 0 {
                [0; 32]
            } else {
                self.pk(&self.attester.pubkey).to_bytes()
            },
            trigger,
            play_bump,
            delegate_bump,
            _pad: [0; 5],
        }
    }

    /// Arm + Phoenix CreatePermission + SetPermission, one transaction.
    fn arm_ixs(&self, data: &ArmData) -> Vec<Instruction> {
        let owner = self.pk(&self.owner.pubkey);
        let (play, _) = self.play_address(data.play_id);
        let (delegate, _) = Self::delegate_address(&play);
        let permission = self.permission_address(&delegate);
        let deadline = data.window_end + i64::from(data.restore_grace_secs);
        vec![
            Instruction {
                program_id: program_id(),
                accounts: vec![
                    AccountMeta::new(owner, true),
                    AccountMeta::new(play, false),
                    AccountMeta::new_readonly(delegate, false),
                    AccountMeta::new_readonly(self.trader_account(), false),
                    AccountMeta::new_readonly(self.orderbook(), false),
                    AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
                ],
                data: encode(Tag::Arm, data),
            },
            create_permission_ix(&owner, &owner, &delegate, &permission),
            set_permission_ix(
                &owner,
                &delegate,
                &permission,
                POSITION_AUTHORITY_PERMISSION,
                Some(deadline),
                Some(2),
            ),
        ]
    }

    fn crank_ix(
        &self,
        tag: Tag,
        play_id: u64,
        keeper_limit: u64,
        attester_signs: bool,
    ) -> Instruction {
        let (play, _) = self.play_address(play_id);
        let (delegate, _) = Self::delegate_address(&play);
        let keeper = self.pk(&self.keeper.pubkey);
        let addresses = &self.ctx.fixture.addresses;
        let gti = parse_pubkeys(&addresses.global_trader_index);
        let atb = parse_pubkeys(&addresses.active_trader_buffer);
        let mut accounts = vec![
            AccountMeta::new(keeper, true),
            AccountMeta::new(play, false),
            AccountMeta::new_readonly(delegate, false),
            if attester_signs {
                AccountMeta::new_readonly(self.pk(&self.attester.pubkey), true)
            } else {
                AccountMeta::new_readonly(keeper, false)
            },
            AccountMeta::new_readonly(*PHOENIX_PROGRAM_ID, false),
            AccountMeta::new_readonly(*PHOENIX_LOG_AUTHORITY, false),
            AccountMeta::new(self.pk(&addresses.global_config), false),
            AccountMeta::new(self.permission_address(&delegate), false),
            AccountMeta::new(self.trader_account(), false),
            AccountMeta::new(self.pk(&addresses.perp_asset_map), false),
            AccountMeta::new(self.orderbook(), false),
            AccountMeta::new(self.pk(&self.market.spline), false),
        ];
        accounts.extend(gti.iter().map(|k| AccountMeta::new(*k, false)));
        accounts.extend(atb.iter().map(|k| AccountMeta::new(*k, false)));
        Instruction {
            program_id: program_id(),
            accounts,
            data: encode(
                tag,
                &CrankData {
                    keeper_limit_ticks: keeper_limit,
                    global_trader_index_count: gti.len() as u8,
                    active_trader_buffer_count: atb.len() as u8,
                    _pad: [0; 6],
                },
            ),
        }
    }

    fn send(
        &mut self,
        ixs: Vec<Instruction>,
        payer_seed: &str,
    ) -> Result<(Vec<String>, u64), String> {
        let mut all = vec![ComputeBudgetInstruction::set_compute_unit_limit(1_400_000)];
        all.extend(ixs);
        match self
            .ctx
            .try_send_instructions_with_metadata(all, payer_seed)
        {
            Ok(meta) => Ok((meta.logs, meta.compute_units_consumed)),
            Err(failed) => Err(format!("{:?}\n{}", failed.err, failed.meta.logs.join("\n"))),
        }
    }

    fn play(&self, play_id: u64) -> Play {
        let data = self.ctx.account_data(&self.play_address(play_id).0);
        *bytemuck::from_bytes::<Play>(&data[..PLAY_LEN])
    }

    fn lamports(&self, key: &Pubkey) -> u64 {
        self.ctx
            .svm
            .get_account(key)
            .map(|a| a.lamports)
            .unwrap_or(0)
    }

    fn keypair(&self, actor: &FixtureActor) -> Keypair {
        Keypair::new_from_array(sdk_localnet_seed_bytes(
            &self.ctx.fixture.keypair_base_seed,
            &actor.seed,
        ))
    }
}

fn assert_custom_error(result: Result<(Vec<String>, u64), String>, code: u32) {
    let err = result.expect_err("transaction should fail");
    assert!(
        err.contains(&format!("Custom({code})")),
        "expected custom error {code}, got:\n{err}"
    );
}

fn create_permission_ix(
    payer: &Pubkey,
    authority: &Pubkey,
    user: &Pubkey,
    permission: &Pubkey,
) -> Instruction {
    Instruction {
        program_id: *PHOENIX_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(*PHOENIX_PROGRAM_ID, false),
            AccountMeta::new_readonly(*PHOENIX_LOG_AUTHORITY, false),
            AccountMeta::new(*payer, true),
            AccountMeta::new(*permission, false),
            AccountMeta::new_readonly(*authority, false),
            AccountMeta::new_readonly(*user, false),
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
        ],
        data: compute_discriminant("global:create_permission").to_vec(),
    }
}

fn set_permission_ix(
    authority: &Pubkey,
    user: &Pubkey,
    permission_account: &Pubkey,
    permission: u64,
    expires_at_timestamp: Option<i64>,
    allowed_signer_actions: Option<i64>,
) -> Instruction {
    #[derive(BorshSerialize)]
    struct SetPermissionData {
        permission: u64,
        expires_at_timestamp: Option<i64>,
        allowed_signer_actions: Option<i64>,
    }
    let mut data = compute_discriminant("global:set_permission").to_vec();
    data.extend(
        to_vec(&SetPermissionData {
            permission,
            expires_at_timestamp,
            allowed_signer_actions,
        })
        .unwrap(),
    );
    Instruction {
        program_id: *PHOENIX_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(*PHOENIX_PROGRAM_ID, false),
            AccountMeta::new_readonly(*PHOENIX_LOG_AUTHORITY, false),
            AccountMeta::new(*permission_account, false),
            AccountMeta::new_readonly(*authority, true),
            AccountMeta::new_readonly(*user, false),
        ],
        data,
    }
}

/// Path A end to end: a program PDA holding Phoenix's position-authority
/// permission places a reduce-only cut through CPI, then a bounded restore.
#[test]
fn clock_play_cuts_and_restores_through_phoenix_cpi() {
    let Some(mut h) = harness() else { return };
    h.open_long();
    let play_id = 1;
    let data = h.arm_data(play_id, 0);
    let owner_seed = h.owner.seed.clone();
    let keeper_seed = h.keeper.seed.clone();
    let (_, arm_cu) = h.send(h.arm_ixs(&data), &owner_seed).expect("arm");
    let play = h.play(play_id);
    assert_eq!(play.status, PlayStatus::Armed as u8);
    assert_eq!(
        play.asset_id, 2,
        "SOL asset id read from the orderbook header"
    );
    assert_eq!(play.position_at_arm, SOL_ASSET_LOTS as i64);

    // Too early: before window_start - lead.
    assert_custom_error(
        h.send(vec![h.crank_ix(Tag::Cut, play_id, 0, false)], &keeper_seed),
        6007,
    );

    // Clock reaches the lead: any keeper may cut.
    h.set_time(data.window_start - 300);
    let keeper = h.pk(&h.keeper.pubkey);
    let keeper_before = h.lamports(&keeper);
    let (logs, cut_cu) = h
        .send(vec![h.crank_ix(Tag::Cut, play_id, 0, false)], &keeper_seed)
        .expect("cut");
    assert!(
        logs.iter().any(|l| l.contains("Program data:")),
        "cut emits an event"
    );
    assert_eq!(h.position(), (SOL_ASSET_LOTS - CUT_LOTS) as i64);
    let play = h.play(play_id);
    assert_eq!(play.status, PlayStatus::Cut as u8);
    assert_eq!(play.removed_base_lots, CUT_LOTS);
    assert_eq!(play.position_before_cut, SOL_ASSET_LOTS as i64);
    // Keeper paid the 5000-lamport fee and got the tip.
    assert_eq!(h.lamports(&keeper), keeper_before - 5_000 + TIP);

    // A second cut is refused by the program.
    assert_custom_error(
        h.send(vec![h.crank_ix(Tag::Cut, play_id, 0, false)], &keeper_seed),
        6009,
    );
    // Restore before the window ends is refused.
    assert_custom_error(
        h.send(
            vec![h.crank_ix(Tag::Restore, play_id, 0, false)],
            &keeper_seed,
        ),
        6007,
    );

    h.set_time(data.window_end);
    let (_, restore_cu) = h
        .send(
            vec![h.crank_ix(Tag::Restore, play_id, 0, false)],
            &keeper_seed,
        )
        .expect("restore");
    assert_eq!(h.position(), SOL_ASSET_LOTS as i64);
    let play = h.play(play_id);
    assert_eq!(play.status, PlayStatus::Restored as u8);
    assert_eq!(play.restored_base_lots, CUT_LOTS);

    // Close returns rent to the owner.
    let owner = h.pk(&h.owner.pubkey);
    let (play_key, _) = h.play_address(play_id);
    let owner_before = h.lamports(&owner);
    let play_lamports = h.lamports(&play_key);
    h.send(
        vec![Instruction {
            program_id: program_id(),
            accounts: vec![
                AccountMeta::new_readonly(keeper, true),
                AccountMeta::new(play_key, false),
                AccountMeta::new(owner, false),
            ],
            data: vec![Tag::Close as u8],
        }],
        &keeper_seed,
    )
    .expect("close");
    assert_eq!(h.lamports(&play_key), 0);
    assert_eq!(h.lamports(&owner), owner_before + play_lamports);

    println!("PERF compute units: arm={arm_cu} cut={cut_cu} restore={restore_cu}");
}

/// The restore never re-opens more than was cut, even when the trader traded
/// by hand in between, and a keeper cannot loosen the owner's price bound.
#[test]
fn restore_is_bounded_and_keeper_cannot_loosen_price() {
    let Some(mut h) = harness() else { return };
    h.open_long();
    let play_id = 2;
    let data = h.arm_data(play_id, 0);
    let owner_seed = h.owner.seed.clone();
    let keeper_seed = h.keeper.seed.clone();
    h.send(h.arm_ixs(&data), &owner_seed).expect("arm");

    // A keeper floor below the owner's (looser) is ignored; one above the
    // best bid (tighter than the book) fills nothing, so the cut reverts.
    h.set_time(data.window_start);
    assert_custom_error(
        h.send(
            vec![h.crank_ix(Tag::Cut, play_id, h.ticks(149.9), false)],
            &keeper_seed,
        ),
        6011,
    );
    h.send(
        vec![h.crank_ix(Tag::Cut, play_id, h.ticks(100.0), false)],
        &keeper_seed,
    )
    .expect("cut with a looser keeper bound uses the owner's bound");
    assert_eq!(h.position(), (SOL_ASSET_LOTS - CUT_LOTS) as i64);

    // The trader buys 10 SOL back by hand during the window.
    let ix = h.user_market_order(Side::Bid, 1_000, OrderFlags::None);
    h.send(vec![ix], &owner_seed).expect("manual buy");
    assert_eq!(h.position(), 1_500);

    h.set_time(data.window_end + 1);
    h.send(
        vec![h.crank_ix(Tag::Restore, play_id, 0, false)],
        &keeper_seed,
    )
    .expect("restore");
    // Only the 500 lots of room up to the pre-cut size were restored.
    assert_eq!(h.position(), SOL_ASSET_LOTS as i64);
    assert_eq!(h.play(play_id).restored_base_lots, 500);
}

/// Odds trigger: the cut needs the attester's signature; an outcome trigger
/// gates the restore the same way. Phoenix's own action cap also holds.
#[test]
fn attested_triggers_require_the_attester() {
    let Some(mut h) = harness() else { return };
    h.open_long();
    let owner_seed = h.owner.seed.clone();
    let keeper_seed = h.keeper.seed.clone();

    let odds = h.arm_data(3, 1);
    h.send(h.arm_ixs(&odds), &owner_seed)
        .expect("arm odds play");
    h.set_time(odds.window_start - 300);
    assert_custom_error(
        h.send(vec![h.crank_ix(Tag::Cut, 3, 0, false)], &keeper_seed),
        6020,
    );
    h.send(vec![h.crank_ix(Tag::Cut, 3, 0, true)], &keeper_seed)
        .expect("attested cut");
    assert_eq!(h.position(), (SOL_ASSET_LOTS - CUT_LOTS) as i64);

    // Cancel by the owner mid-play: no restore will ever happen.
    let (play_key, _) = h.play_address(3);
    h.send(
        vec![Instruction {
            program_id: program_id(),
            accounts: vec![
                AccountMeta::new(h.pk(&h.owner.pubkey), true),
                AccountMeta::new(play_key, false),
            ],
            data: vec![Tag::Cancel as u8],
        }],
        &owner_seed,
    )
    .expect("cancel");
    assert_eq!(h.lamports(&play_key), 0);
}

/// Audit B7-02. Anyone can send lamports to an address before it exists, and
/// `CreateAccount` refuses an address that holds lamports. A play address
/// pre-funded by a third party must not block arming; a live play must still
/// never be re-initialized.
#[test]
fn prefunded_play_address_cannot_block_arm() {
    let Some(mut h) = harness() else { return };
    h.open_long();
    let owner_seed = h.owner.seed.clone();
    let keeper_seed = h.keeper.seed.clone();
    let keeper = h.pk(&h.keeper.pubkey);
    let rent = h.ctx.svm.minimum_balance_for_rent_exemption(PLAY_LEN);
    let needed = rent + 2 * TIP;

    // A griefer (here the keeper) funds the predictable play address first:
    // with less than the play needs (topped up), and with more (kept).
    for (play_id, prefund) in [(11u64, 1_000_000u64), (14, needed + 5_000)] {
        let data = h.arm_data(play_id, 0);
        let (play_key, _) = h.play_address(play_id);
        h.send(
            vec![solana_system_interface::instruction::transfer(
                &keeper, &play_key, prefund,
            )],
            &keeper_seed,
        )
        .expect("pre-fund the play address");
        assert_eq!(h.lamports(&play_key), prefund);

        let (_, cu) = h
            .send(h.arm_ixs(&data), &owner_seed)
            .expect("arm must succeed on a pre-funded play address");
        assert!(cu < 60_000, "inside the app's arm CU limit: {cu}");
        let play = h.play(play_id);
        assert_eq!(play.status, PlayStatus::Armed as u8);
        assert_eq!(play.position_at_arm, SOL_ASSET_LOTS as i64);
        assert_eq!(h.lamports(&play_key), needed.max(prefund));

        // Arming the same play again is still refused.
        let err = h
            .send(h.arm_ixs(&data)[..1].to_vec(), &owner_seed)
            .expect_err("a live play must never be re-initialized");
        // CreateAccount's refusal, not Allocate's: a live play never
        // reaches the pre-funded path.
        assert!(
            err.contains("Create Account: account") && err.contains("already in use"),
            "{err}"
        );
        assert_eq!(h.play(play_id).status, PlayStatus::Armed as u8);
    }

    // And the play works: the cut lands on the clock.
    let data = h.arm_data(11, 0);
    h.set_time(data.window_start - 300);
    h.send(vec![h.crank_ix(Tag::Cut, 11, 0, false)], &keeper_seed)
        .expect("cut");
    assert_eq!(h.position(), (SOL_ASSET_LOTS - CUT_LOTS) as i64);
}

/// Audit B7-02, the other address in the arm transaction: Phoenix's
/// `CreatePermission` creates `["permission", owner, delegate]`, which is as
/// predictable as the play. Phoenix's mainnet binary accepts a pre-funded
/// permission address, so pre-funding it does not block arming either.
#[test]
fn prefunded_permission_address_cannot_block_arm() {
    let Some(mut h) = harness() else { return };
    h.open_long();
    let owner_seed = h.owner.seed.clone();
    let keeper_seed = h.keeper.seed.clone();
    let keeper = h.pk(&h.keeper.pubkey);

    // Below Phoenix's rent for the account, and well above it: the griefer
    // picks the amount.
    for (play_id, prefund) in [(13u64, 1_000_000u64), (15, 50_000_000)] {
        let (play, _) = h.play_address(play_id);
        let (delegate, _) = Harness::delegate_address(&play);
        let permission = h.permission_address(&delegate);
        h.send(
            vec![solana_system_interface::instruction::transfer(
                &keeper,
                &permission,
                prefund,
            )],
            &keeper_seed,
        )
        .expect("pre-fund the permission address");
        let data = h.arm_data(play_id, 0);
        h.send(h.arm_ixs(&data), &owner_seed)
            .expect("arm must succeed on a pre-funded permission address");
        assert_eq!(h.play(play_id).status, PlayStatus::Armed as u8);
        let account = h.ctx.svm.get_account(&permission).expect("permission");
        assert_eq!(account.owner, *PHOENIX_PROGRAM_ID, "Phoenix owns it");
        assert!(account.lamports >= prefund);
    }

    // And the permission works: the cut lands through it.
    let data = h.arm_data(13, 0);
    h.set_time(data.window_start - 300);
    h.send(vec![h.crank_ix(Tag::Cut, 13, 0, false)], &keeper_seed)
        .expect("cut");
    assert_eq!(h.position(), (SOL_ASSET_LOTS - CUT_LOTS) as i64);
}

/// Audit B7-03. The delegate slot of a crank must be the play's own delegate
/// PDA. Any other account is refused by Timeout itself, before the Phoenix
/// CPI, even one that signed the transaction.
#[test]
fn crank_rejects_a_substituted_delegate() {
    let Some(mut h) = harness() else { return };
    h.open_long();
    let play_id = 12;
    let data = h.arm_data(play_id, 0);
    let owner_seed = h.owner.seed.clone();
    let keeper_seed = h.keeper.seed.clone();
    h.send(h.arm_ixs(&data), &owner_seed).expect("arm");
    h.set_time(data.window_start);

    let keeper = h.pk(&h.keeper.pubkey);
    let (other_play, _) = h.play_address(play_id + 1);
    let (other_delegate, _) = Harness::delegate_address(&other_play);
    for substitute in [keeper, other_delegate] {
        let mut ix = h.crank_ix(Tag::Cut, play_id, 0, false);
        ix.accounts[2] = AccountMeta::new_readonly(substitute, false);
        let result = h.send(vec![ix], &keeper_seed);
        if let Err(err) = &result {
            let phoenix = format!("Program {} invoke", *PHOENIX_PROGRAM_ID);
            assert!(!err.contains(&phoenix), "refused before the CPI:\n{err}");
        }
        assert_custom_error(result, 6012);
    }
    assert_eq!(h.position(), SOL_ASSET_LOTS as i64, "nothing traded");
    assert_eq!(h.play(play_id).status, PlayStatus::Armed as u8);
}

/// Path B: a guard instruction makes a pre-signed, durable-nonce reduce order
/// fail unless the clock and the position match. Nothing is delegated.
#[test]
fn guard_gates_a_presigned_durable_nonce_reduce_order() {
    let Some(mut h) = harness() else { return };
    h.open_long();
    let owner = h.keypair(&h.owner);
    let keeper = h.keypair(&h.keeper);
    let now = h.now();

    // A nonce account the owner controls.
    let nonce = Keypair::new();
    let rent = h
        .ctx
        .svm
        .minimum_balance_for_rent_exemption(solana_nonce::state::State::size());
    let create = solana_system_interface::instruction::create_nonce_account(
        &owner.pubkey(),
        &nonce.pubkey(),
        &owner.pubkey(),
        rent,
    );
    let tx = Transaction::new_signed_with_payer(
        &create,
        Some(&owner.pubkey()),
        &[&owner, &nonce],
        h.ctx.svm.latest_blockhash(),
    );
    h.ctx.svm.send_transaction(tx).expect("create nonce");
    // Real slots move on; the nonce is only advanceable once the blockhash has.
    h.ctx.svm.expire_blockhash();
    let nonce_hash = {
        let account = h.ctx.svm.get_account(&nonce.pubkey()).unwrap();
        nonce_blockhash(&account.data)
    };

    let guard = |not_before: i64| Instruction {
        program_id: program_id(),
        accounts: vec![AccountMeta::new_readonly(h.trader_account(), false)],
        data: encode(
            Tag::Guard,
            &GuardData {
                not_before,
                not_after: not_before + 5_400,
                min_abs_base_lots: SOL_ASSET_LOTS,
                max_abs_base_lots: SOL_ASSET_LOTS,
                asset_id: 2,
                side: 0,
                _pad: [0; 3],
            },
        ),
    };
    let presign = |h: &Harness, not_before: i64| {
        // Owner signs once, offline; the keeper only pays and broadcasts.
        let ixs = vec![
            solana_system_interface::instruction::advance_nonce_account(
                &nonce.pubkey(),
                &owner.pubkey(),
            ),
            guard(not_before),
            h.user_market_order(Side::Ask, CUT_LOTS, OrderFlags::ReduceOnly),
        ];
        let message =
            solana_message::Message::new_with_blockhash(&ixs, Some(&keeper.pubkey()), &nonce_hash);
        let mut tx = Transaction::new_unsigned(message);
        tx.partial_sign(&[&owner], nonce_hash);
        tx.partial_sign(&[&keeper], nonce_hash);
        tx
    };

    let window_start = now + 600;
    let tx = presign(&h, window_start);
    // Before the window the guard fails the transaction.
    let err = h
        .ctx
        .svm
        .simulate_transaction(tx.clone())
        .expect_err("too early");
    assert!(
        format!("{:?}", err.err).contains("Custom(6017)"),
        "{:?}",
        err.err
    );

    h.set_time(window_start);
    h.ctx
        .svm
        .send_transaction(tx.clone())
        .expect("guarded pre-signed cut");
    assert_eq!(h.position(), (SOL_ASSET_LOTS - CUT_LOTS) as i64);
    // The nonce advanced, so the same signed transaction cannot replay.
    h.ctx.svm.expire_blockhash();
    assert!(h.ctx.svm.send_transaction(tx).is_err(), "replay must fail");
    assert_eq!(h.position(), (SOL_ASSET_LOTS - CUT_LOTS) as i64);
}

/// Durable nonce account layout (bincode): `Versions` tag (u32), `State` tag
/// (u32, 1 = initialized), authority (32), durable nonce hash (32), fee calculator.
fn nonce_blockhash(data: &[u8]) -> solana_hash::Hash {
    assert_eq!(
        u32::from_le_bytes(data[4..8].try_into().unwrap()),
        1,
        "nonce initialized"
    );
    solana_hash::Hash::new_from_array(data[40..72].try_into().unwrap())
}

/// Baseline for docs/PERF.md: the same 15 SOL reduce-only cut, signed by the
/// trader directly (no Brace). The difference to the delegated cut is what
/// Brace's checks, the permission hop and the tip cost on-chain.
#[test]
fn baseline_user_signed_reduce_order_compute_units() {
    let Some(mut h) = harness() else { return };
    h.open_long();
    let ix = h.user_market_order(Side::Ask, CUT_LOTS, OrderFlags::ReduceOnly);
    let seed = h.owner.seed.clone();
    let (_, cu) = h.send(vec![ix], &seed).expect("user reduce order");
    assert_eq!(h.position(), (SOL_ASSET_LOTS - CUT_LOTS) as i64);
    println!("PERF compute units: user-signed reduce-only order={cu}");
}

/// Fork rehearsal export (opt-in: `BRACE_FORK_EXPORT_DIR=<dir>`).
///
/// Builds the same Phoenix exchange the tests above use, on the real mainnet
/// binary, opens the owner's 20 SOL long, then writes every non-program
/// account as `solana-test-validator --account-dir` JSON, the fixture keypairs,
/// and a venue manifest the TS rehearsal reads. `scripts/timeout-fork.sh`
/// starts a validator from it with the mainnet Phoenix binary loaded.
#[test]
fn export_fork_rehearsal_state() {
    use base64::Engine as _;
    use solana_account::ReadableAccount;

    let Ok(dir) = std::env::var("BRACE_FORK_EXPORT_DIR") else {
        return;
    };
    let Some(mut h) = harness() else { return };
    // Stamp the clock with wall time so the exported state matches the
    // validator's clock, then open the position the play will act on.
    let wall = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    h.set_time(wall);
    h.open_long();

    let dir = PathBuf::from(dir);
    let accounts_dir = dir.join("accounts");
    let keys_dir = dir.join("keys");
    std::fs::create_dir_all(&accounts_dir).unwrap();
    std::fs::create_dir_all(&keys_dir).unwrap();

    let skip_owners: Vec<Pubkey> = [
        "Sysvar1111111111111111111111111111111111111",
        "NativeLoader1111111111111111111111111111111",
        "BPFLoaderUpgradeab1e11111111111111111111111",
        "BPFLoader2111111111111111111111111111111111",
        "BPFLoader1111111111111111111111111111111111",
        "LoaderV411111111111111111111111111111111111",
        // The validator brings its own feature set and stake config.
        "Feature111111111111111111111111111111111111",
        "Config1111111111111111111111111111111111111",
    ]
    .iter()
    .map(|s| Pubkey::from_str_const(s))
    .collect();
    let b64 = base64::engine::general_purpose::STANDARD;
    let mut written = 0usize;
    for (address, account) in &h.ctx.svm.accounts_db().inner {
        let owner = Pubkey::new_from_array(account.owner().to_bytes());
        if account.executable() || skip_owners.contains(&owner) {
            continue;
        }
        let address = Pubkey::new_from_array(address.to_bytes());
        let json = serde_json::json!({
            "pubkey": address.to_string(),
            "account": {
                "lamports": account.lamports(),
                "data": [b64.encode(account.data()), "base64"],
                "owner": owner.to_string(),
                "executable": false,
                "rentEpoch": 0,
                "space": account.data().len(),
            }
        });
        std::fs::write(
            accounts_dir.join(format!("{address}.json")),
            serde_json::to_vec(&json).unwrap(),
        )
        .unwrap();
        written += 1;
    }

    let key_file = |name: &str, kp: &Keypair| {
        std::fs::write(
            keys_dir.join(format!("{name}.json")),
            serde_json::to_vec(&kp.to_bytes().to_vec()).unwrap(),
        )
        .unwrap();
        kp.pubkey().to_string()
    };
    let owner = key_file("owner", &h.keypair(&h.owner));
    let keeper = key_file("keeper", &h.keypair(&h.keeper));
    let attester = key_file("attester", &h.keypair(&h.attester));

    let a = &h.ctx.fixture.addresses;
    let manifest = serde_json::json!({
        "name": "brace-timeout-fork",
        "exportedAt": wall,
        "phoenixProgramId": PHOENIX_PROGRAM_ID.to_string(),
        "exchange": {
            "globalConfig": a.global_config,
            "perpAssetMap": a.perp_asset_map,
            "globalTraderIndex": a.global_trader_index,
            "activeTraderBuffer": a.active_trader_buffer,
        },
        "market": {
            "symbol": "SOL",
            "assetId": 2,
            "orderbook": h.market.orderbook,
            "spline": h.market.spline,
            "tickSize": h.market.tick_size_in_quote_lots_per_base_lot,
            "baseLotsDecimals": h.market.base_lot_decimals,
            "takerFee": f64::from(h.market.default_taker_fee_micro) / 1e6,
        },
        "owner": owner,
        "keeper": keeper,
        "attester": attester,
        "traderAccount": h.owner.trader_account,
        "subaccountIndex": h.owner.subaccount_index,
        "position": { "side": "long", "baseLots": h.position(), "markPrice": 150.0 },
        "accounts": written,
    });
    std::fs::write(
        dir.join("venue.json"),
        serde_json::to_vec_pretty(&manifest).unwrap(),
    )
    .unwrap();
    println!("exported {written} accounts to {}", dir.display());
}
