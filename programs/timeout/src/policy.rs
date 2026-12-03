//! The play's rules as pure functions. Everything that decides *whether* the
//! program may act and *how much* lives here, free of account plumbing, so it
//! is unit- and property-tested on the host and costs few compute units
//! on-chain.
//!
//! Phoenix's delegate permission cannot be narrowed by market, size, side or
//! reduce-only. These functions are that narrowing:
//!
//! * the cut is reduce-only, on one market, at most `cut_base_lots`, and only
//!   inside `[window_start - lead, window_end)`;
//! * the restore is on the same market and side, at most what the cut removed
//!   (and at most `restore_base_lots`), never takes the position past its size
//!   just before the cut, and only inside `[window_end, restore_deadline]`;
//! * both legs carry a hard worst-price bound set by the owner; a keeper may
//!   tighten it but never loosen it.

use crate::error::TimeoutError;
use crate::state::{Play, PlayStatus, PositionSide, Trigger};

/// Longest event window a play may cover.
pub const MAX_WINDOW_SECS: i64 = 24 * 60 * 60;
/// Longest clock lead before `window_start` for a clock trigger.
pub const MAX_LEAD_SECS: u32 = 60 * 60;
/// Longest lead for an odds trigger: the attester may fire the cut as soon as
/// the odds cross the line, up to a day before the event.
pub const MAX_ATTESTED_LEAD_SECS: u32 = 24 * 60 * 60;
/// Shortest and longest time a keeper has to land the restore.
pub const MIN_RESTORE_GRACE_SECS: u32 = 60;
pub const MAX_RESTORE_GRACE_SECS: u32 = 6 * 60 * 60;
/// How far back a window may start when arming (arming late still cuts).
pub const MAX_ARM_LATENESS_SECS: i64 = 0;

/// Parameters the owner signs when arming. Plain data, already decoded.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ArmArgs {
    pub play_id: u64,
    pub cut_base_lots: u64,
    pub restore_base_lots: u64,
    pub window_start: i64,
    pub window_end: i64,
    pub lead_secs: u32,
    pub restore_grace_secs: u32,
    pub cut_limit_ticks: u64,
    pub restore_limit_ticks: u64,
    pub tip_per_leg_lamports: u64,
    pub trigger: u8,
    /// Co-signer for attested legs; all zero for a clock trigger.
    pub attester: [u8; 32],
}

/// What `validate_arm` derives from the arguments.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ArmPlan {
    pub side: PositionSide,
    pub restore_deadline: i64,
    pub flags: u8,
}

/// Phoenix order side, kept local so the policy does not depend on the SDK.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OrderSide {
    /// Buy.
    Bid,
    /// Sell.
    Ask,
}

impl OrderSide {
    pub fn is_sell(self) -> bool {
        matches!(self, OrderSide::Ask)
    }
}

/// Check arm arguments against the clock and the live position.
pub fn validate_arm(
    now: i64,
    args: &ArmArgs,
    position_base_lots: i64,
) -> Result<ArmPlan, TimeoutError> {
    let trigger = Trigger::from_u8(args.trigger).ok_or(TimeoutError::UnsupportedTrigger)?;
    let flags = trigger.flags();
    let has_attester = args.attester != [0u8; 32];
    if flags != 0 && !has_attester {
        return Err(TimeoutError::MissingAttester);
    }
    let max_lead = if trigger == Trigger::Odds {
        MAX_ATTESTED_LEAD_SECS
    } else {
        MAX_LEAD_SECS
    };
    if args.window_start >= args.window_end {
        return Err(TimeoutError::InvalidWindow);
    }
    let window_len = args
        .window_end
        .checked_sub(args.window_start)
        .ok_or(TimeoutError::Overflow)?;
    if window_len > MAX_WINDOW_SECS || args.window_end <= now {
        return Err(TimeoutError::InvalidWindow);
    }
    if args.lead_secs > max_lead
        || args.restore_grace_secs < MIN_RESTORE_GRACE_SECS
        || args.restore_grace_secs > MAX_RESTORE_GRACE_SECS
    {
        return Err(TimeoutError::InvalidGrace);
    }
    if args.cut_base_lots == 0 || args.restore_base_lots > args.cut_base_lots {
        return Err(TimeoutError::InvalidSize);
    }
    if args.cut_limit_ticks == 0 || (args.restore_base_lots > 0 && args.restore_limit_ticks == 0) {
        return Err(TimeoutError::MissingPriceLimit);
    }
    let side = PositionSide::of(position_base_lots).ok_or(TimeoutError::NoPosition)?;
    if args.cut_base_lots > position_base_lots.unsigned_abs() {
        return Err(TimeoutError::InvalidSize);
    }
    let restore_deadline = args
        .window_end
        .checked_add(i64::from(args.restore_grace_secs))
        .ok_or(TimeoutError::Overflow)?;
    Ok(ArmPlan {
        side,
        restore_deadline,
        flags,
    })
}

/// Does this leg need the attester, and if so did the right key sign?
pub fn check_attester(
    play: &Play,
    flag: u8,
    signer: Option<&[u8; 32]>,
) -> Result<(), TimeoutError> {
    if play.flags & flag == 0 {
        return Ok(());
    }
    match signer {
        Some(key) if *key == play.attester => Ok(()),
        _ => Err(TimeoutError::MissingAttester),
    }
}

/// Side of the cut order: the opposite of the position.
pub fn cut_order_side(side: PositionSide) -> OrderSide {
    match side {
        PositionSide::Long => OrderSide::Ask,
        PositionSide::Short => OrderSide::Bid,
    }
}

/// Side of the restore order: the same as the position.
pub fn restore_order_side(side: PositionSide) -> OrderSide {
    match side {
        PositionSide::Long => OrderSide::Bid,
        PositionSide::Short => OrderSide::Ask,
    }
}

/// The price bound actually sent to Phoenix. `keeper_limit == 0` means the
/// keeper offered none. A sell keeps the higher floor, a buy the lower cap.
pub fn effective_limit(order: OrderSide, owner_limit: u64, keeper_limit: u64) -> u64 {
    if keeper_limit == 0 {
        return owner_limit;
    }
    if order.is_sell() {
        owner_limit.max(keeper_limit)
    } else {
        owner_limit.min(keeper_limit)
    }
}

/// May the cut fire now?
pub fn check_cut_window(now: i64, play: &Play) -> Result<(), TimeoutError> {
    if play.status() != Some(PlayStatus::Armed) {
        return Err(TimeoutError::WrongStatus);
    }
    let opens_at = play.window_start.saturating_sub(i64::from(play.lead_secs));
    if now < opens_at {
        return Err(TimeoutError::TooEarly);
    }
    if now >= play.window_end {
        return Err(TimeoutError::TooLate);
    }
    Ok(())
}

/// How many base lots the cut should try to remove from `current`.
pub fn plan_cut(play: &Play, current: i64) -> Result<u64, TimeoutError> {
    let side = play.side().ok_or(TimeoutError::AccountMismatch)?;
    if PositionSide::of(current) != Some(side) {
        return Err(TimeoutError::PositionChanged);
    }
    let size = play.cut_base_lots.min(current.unsigned_abs());
    if size == 0 {
        return Err(TimeoutError::InvalidSize);
    }
    Ok(size)
}

/// Base lots a reduce-only order removed, from the position before and after.
pub fn measure_reduction(side: PositionSide, before: i64, after: i64) -> Result<u64, TimeoutError> {
    if after != 0 && PositionSide::of(after) != Some(side) {
        return Err(TimeoutError::PositionChanged);
    }
    let removed = before
        .unsigned_abs()
        .checked_sub(after.unsigned_abs())
        .ok_or(TimeoutError::PositionChanged)?;
    if removed == 0 {
        return Err(TimeoutError::NoFill);
    }
    Ok(removed)
}

/// May the restore fire now?
pub fn check_restore_window(now: i64, play: &Play) -> Result<(), TimeoutError> {
    if play.status() != Some(PlayStatus::Cut) {
        return Err(TimeoutError::WrongStatus);
    }
    if now < play.window_end {
        return Err(TimeoutError::TooEarly);
    }
    if now > play.restore_deadline {
        return Err(TimeoutError::TooLate);
    }
    Ok(())
}

/// How many base lots the restore may add back to `current`. Bounded by what
/// the cut removed, by the owner's restore cap, and by the room left before
/// the position would exceed its size just before the cut.
pub fn plan_restore(play: &Play, current: i64) -> Result<u64, TimeoutError> {
    let side = play.side().ok_or(TimeoutError::AccountMismatch)?;
    if PositionSide::of(current) != Some(side) {
        return Err(TimeoutError::PositionChanged);
    }
    let room = play
        .position_before_cut
        .unsigned_abs()
        .saturating_sub(current.unsigned_abs());
    let size = play.removed_base_lots.min(play.restore_base_lots).min(room);
    if size == 0 {
        return Err(TimeoutError::RestoreBoundExceeded);
    }
    Ok(size)
}

/// Base lots the restore added, checked against the plan.
pub fn measure_restore(
    side: PositionSide,
    before: i64,
    after: i64,
    planned: u64,
) -> Result<u64, TimeoutError> {
    if PositionSide::of(after) != Some(side) {
        return Err(TimeoutError::PositionChanged);
    }
    let added = after
        .unsigned_abs()
        .checked_sub(before.unsigned_abs())
        .ok_or(TimeoutError::PositionChanged)?;
    if added == 0 {
        return Err(TimeoutError::NoFill);
    }
    if added > planned {
        return Err(TimeoutError::RestoreBoundExceeded);
    }
    Ok(added)
}

/// May anyone close the play and return its lamports to the owner?
pub fn check_closable(now: i64, play: &Play) -> Result<(), TimeoutError> {
    match play.status() {
        Some(PlayStatus::Restored) => Ok(()),
        Some(PlayStatus::Armed) if now >= play.window_end => Ok(()),
        Some(PlayStatus::Cut) if now > play.restore_deadline => Ok(()),
        _ => Err(TimeoutError::NotClosable),
    }
}

/// Path B guard: is a pre-signed transaction allowed to run now, against this
/// position? `min_abs..=max_abs` bounds the absolute position, `side` its sign.
pub fn check_guard(
    now: i64,
    not_before: i64,
    not_after: i64,
    side: PositionSide,
    min_abs: u64,
    max_abs: u64,
    current: i64,
) -> Result<(), TimeoutError> {
    if now < not_before || now > not_after {
        return Err(TimeoutError::GuardClock);
    }
    if PositionSide::of(current) != Some(side) {
        return Err(TimeoutError::GuardPosition);
    }
    let abs = current.unsigned_abs();
    if abs < min_abs || abs > max_abs {
        return Err(TimeoutError::GuardPosition);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::{
        FLAG_CUT_NEEDS_ATTESTER, FLAG_RESTORE_NEEDS_ATTESTER, PLAY_DISCRIMINATOR, PLAY_VERSION,
    };
    use bytemuck::Zeroable;
    use proptest::prelude::*;

    const NOW: i64 = 1_796_400_000;

    fn args() -> ArmArgs {
        ArmArgs {
            play_id: 7,
            cut_base_lots: 750,
            restore_base_lots: 750,
            window_start: NOW + 3_600,
            window_end: NOW + 3_600 + 5_400,
            lead_secs: 300,
            restore_grace_secs: 1_800,
            cut_limit_ticks: 140_000,
            restore_limit_ticks: 160_000,
            tip_per_leg_lamports: 50_000,
            trigger: 0,
            attester: [0; 32],
        }
    }

    fn armed_play(position: i64) -> Play {
        let a = args();
        let plan = validate_arm(NOW, &a, position).unwrap();
        let (side, deadline) = (plan.side, plan.restore_deadline);
        let mut play = Play::zeroed();
        play.discriminator = PLAY_DISCRIMINATOR;
        play.version = PLAY_VERSION;
        play.status = PlayStatus::Armed as u8;
        play.side = side as u8;
        play.lead_secs = a.lead_secs;
        play.position_at_arm = position;
        play.cut_base_lots = a.cut_base_lots;
        play.restore_base_lots = a.restore_base_lots;
        play.window_start = a.window_start;
        play.window_end = a.window_end;
        play.restore_deadline = deadline;
        play
    }

    #[test]
    fn arm_accepts_a_sane_long_play() {
        let plan = validate_arm(NOW, &args(), 1_000).unwrap();
        assert_eq!(plan.side, PositionSide::Long);
        assert_eq!(plan.restore_deadline, args().window_end + 1_800);
        assert_eq!(plan.flags, 0);
    }

    #[test]
    fn attested_triggers_need_an_attester() {
        for trigger in [1u8, 2] {
            let mut a = args();
            a.trigger = trigger;
            assert_eq!(
                validate_arm(NOW, &a, 1_000),
                Err(TimeoutError::MissingAttester)
            );
            a.attester = [9; 32];
            let plan = validate_arm(NOW, &a, 1_000).unwrap();
            assert_eq!(plan.flags, Trigger::from_u8(trigger).unwrap().flags());
        }
        // Odds triggers may lead by up to a day; clock triggers by an hour.
        let mut a = args();
        a.lead_secs = MAX_LEAD_SECS + 1;
        assert_eq!(
            validate_arm(NOW, &a, 1_000),
            Err(TimeoutError::InvalidGrace)
        );
        a.trigger = 1;
        a.attester = [9; 32];
        assert!(validate_arm(NOW, &a, 1_000).is_ok());
        a.lead_secs = MAX_ATTESTED_LEAD_SECS + 1;
        assert_eq!(
            validate_arm(NOW, &a, 1_000),
            Err(TimeoutError::InvalidGrace)
        );
    }

    #[test]
    fn attester_check_only_bites_when_flagged() {
        let mut play = armed_play(1_000);
        assert_eq!(check_attester(&play, FLAG_CUT_NEEDS_ATTESTER, None), Ok(()));
        play.flags = FLAG_CUT_NEEDS_ATTESTER;
        play.attester = [7; 32];
        assert_eq!(
            check_attester(&play, FLAG_CUT_NEEDS_ATTESTER, None),
            Err(TimeoutError::MissingAttester)
        );
        assert_eq!(
            check_attester(&play, FLAG_CUT_NEEDS_ATTESTER, Some(&[8; 32])),
            Err(TimeoutError::MissingAttester)
        );
        assert_eq!(
            check_attester(&play, FLAG_CUT_NEEDS_ATTESTER, Some(&[7; 32])),
            Ok(())
        );
        assert_eq!(
            check_attester(&play, FLAG_RESTORE_NEEDS_ATTESTER, None),
            Ok(())
        );
    }

    type Mutation = fn(&mut ArmArgs);

    #[test]
    fn arm_rejects_bad_inputs() {
        let cases: [(Mutation, TimeoutError); 9] = [
            (|a| a.trigger = 3, TimeoutError::UnsupportedTrigger),
            (
                |a| a.window_end = a.window_start,
                TimeoutError::InvalidWindow,
            ),
            (
                |a| a.window_end = a.window_start + MAX_WINDOW_SECS + 1,
                TimeoutError::InvalidWindow,
            ),
            (
                |a| a.lead_secs = MAX_LEAD_SECS + 1,
                TimeoutError::InvalidGrace,
            ),
            (|a| a.restore_grace_secs = 0, TimeoutError::InvalidGrace),
            (|a| a.cut_base_lots = 0, TimeoutError::InvalidSize),
            (
                |a| a.restore_base_lots = a.cut_base_lots + 1,
                TimeoutError::InvalidSize,
            ),
            (|a| a.cut_limit_ticks = 0, TimeoutError::MissingPriceLimit),
            (
                |a| a.restore_limit_ticks = 0,
                TimeoutError::MissingPriceLimit,
            ),
        ];
        for (mutate, expected) in cases {
            let mut a = args();
            mutate(&mut a);
            assert_eq!(validate_arm(NOW, &a, 1_000), Err(expected));
        }
        // A window that already ended.
        let mut a = args();
        a.window_start = NOW - 100;
        a.window_end = NOW;
        assert_eq!(
            validate_arm(NOW, &a, 1_000),
            Err(TimeoutError::InvalidWindow)
        );
        // No position, or a cut larger than the position.
        assert_eq!(validate_arm(NOW, &args(), 0), Err(TimeoutError::NoPosition));
        assert_eq!(
            validate_arm(NOW, &args(), 500),
            Err(TimeoutError::InvalidSize)
        );
        // Restore cap of zero needs no restore price.
        let mut a = args();
        a.restore_base_lots = 0;
        a.restore_limit_ticks = 0;
        assert!(validate_arm(NOW, &a, 1_000).is_ok());
    }

    #[test]
    fn arm_inside_the_window_is_allowed() {
        let mut a = args();
        a.window_start = NOW - 60;
        assert!(validate_arm(NOW, &a, -1_000).is_ok());
    }

    #[test]
    fn cut_window_honours_lead_and_end() {
        let play = armed_play(1_000);
        let opens = play.window_start - i64::from(play.lead_secs);
        assert_eq!(
            check_cut_window(opens - 1, &play),
            Err(TimeoutError::TooEarly)
        );
        assert_eq!(check_cut_window(opens, &play), Ok(()));
        assert_eq!(check_cut_window(play.window_end - 1, &play), Ok(()));
        assert_eq!(
            check_cut_window(play.window_end, &play),
            Err(TimeoutError::TooLate)
        );
    }

    #[test]
    fn cut_is_capped_and_side_checked() {
        let play = armed_play(1_000);
        assert_eq!(plan_cut(&play, 1_000), Ok(750));
        assert_eq!(plan_cut(&play, 400), Ok(400));
        assert_eq!(plan_cut(&play, 0), Err(TimeoutError::PositionChanged));
        assert_eq!(plan_cut(&play, -400), Err(TimeoutError::PositionChanged));
    }

    #[test]
    fn short_plays_mirror_long_plays() {
        let play = armed_play(-1_000);
        assert_eq!(play.side(), Some(PositionSide::Short));
        assert_eq!(cut_order_side(PositionSide::Short), OrderSide::Bid);
        assert_eq!(restore_order_side(PositionSide::Short), OrderSide::Ask);
        assert_eq!(plan_cut(&play, -1_000), Ok(750));
        assert_eq!(
            measure_reduction(PositionSide::Short, -1_000, -250),
            Ok(750)
        );
    }

    #[test]
    fn keeper_can_only_tighten_the_price_bound() {
        // Selling: a higher floor is tighter.
        assert_eq!(effective_limit(OrderSide::Ask, 100, 0), 100);
        assert_eq!(effective_limit(OrderSide::Ask, 100, 90), 100);
        assert_eq!(effective_limit(OrderSide::Ask, 100, 110), 110);
        // Buying: a lower cap is tighter.
        assert_eq!(effective_limit(OrderSide::Bid, 100, 0), 100);
        assert_eq!(effective_limit(OrderSide::Bid, 100, 110), 100);
        assert_eq!(effective_limit(OrderSide::Bid, 100, 90), 90);
    }

    #[test]
    fn reduction_rejects_flips_and_empty_fills() {
        assert_eq!(measure_reduction(PositionSide::Long, 1_000, 250), Ok(750));
        assert_eq!(measure_reduction(PositionSide::Long, 1_000, 0), Ok(1_000));
        assert_eq!(
            measure_reduction(PositionSide::Long, 1_000, 1_000),
            Err(TimeoutError::NoFill)
        );
        assert_eq!(
            measure_reduction(PositionSide::Long, 1_000, -10),
            Err(TimeoutError::PositionChanged)
        );
        assert_eq!(
            measure_reduction(PositionSide::Long, 1_000, 1_200),
            Err(TimeoutError::PositionChanged)
        );
    }

    #[test]
    fn restore_window_and_bounds() {
        let mut play = armed_play(1_000);
        play.status = PlayStatus::Cut as u8;
        play.position_before_cut = 1_000;
        play.removed_base_lots = 750;
        assert_eq!(
            check_restore_window(play.window_end - 1, &play),
            Err(TimeoutError::TooEarly)
        );
        assert_eq!(check_restore_window(play.window_end, &play), Ok(()));
        assert_eq!(check_restore_window(play.restore_deadline, &play), Ok(()));
        assert_eq!(
            check_restore_window(play.restore_deadline + 1, &play),
            Err(TimeoutError::TooLate)
        );
        assert_eq!(plan_restore(&play, 250), Ok(750));
        // The trader added size by hand: only the room left is restored.
        assert_eq!(plan_restore(&play, 900), Ok(100));
        assert_eq!(
            plan_restore(&play, 1_000),
            Err(TimeoutError::RestoreBoundExceeded)
        );
        // The trader closed or flipped: the program refuses to reopen.
        assert_eq!(plan_restore(&play, 0), Err(TimeoutError::PositionChanged));
        assert_eq!(plan_restore(&play, -5), Err(TimeoutError::PositionChanged));
        // The owner capped the restore below the cut.
        play.restore_base_lots = 300;
        assert_eq!(plan_restore(&play, 250), Ok(300));
        assert_eq!(measure_restore(PositionSide::Long, 250, 550, 300), Ok(300));
        assert_eq!(
            measure_restore(PositionSide::Long, 250, 600, 300),
            Err(TimeoutError::RestoreBoundExceeded)
        );
        assert_eq!(
            measure_restore(PositionSide::Long, 250, 250, 300),
            Err(TimeoutError::NoFill)
        );
    }

    #[test]
    fn closable_only_when_finished_or_expired() {
        let mut play = armed_play(1_000);
        assert_eq!(
            check_closable(play.window_end - 1, &play),
            Err(TimeoutError::NotClosable)
        );
        assert_eq!(check_closable(play.window_end, &play), Ok(()));
        play.status = PlayStatus::Cut as u8;
        assert_eq!(
            check_closable(play.restore_deadline, &play),
            Err(TimeoutError::NotClosable)
        );
        assert_eq!(check_closable(play.restore_deadline + 1, &play), Ok(()));
        play.status = PlayStatus::Restored as u8;
        assert_eq!(check_closable(0, &play), Ok(()));
    }

    #[test]
    fn guard_checks_clock_and_position() {
        let g = |now, current| check_guard(now, 100, 200, PositionSide::Long, 500, 1_000, current);
        assert_eq!(g(99, 800), Err(TimeoutError::GuardClock));
        assert_eq!(g(201, 800), Err(TimeoutError::GuardClock));
        assert_eq!(g(150, 800), Ok(()));
        assert_eq!(g(150, 499), Err(TimeoutError::GuardPosition));
        assert_eq!(g(150, 1_001), Err(TimeoutError::GuardPosition));
        assert_eq!(g(150, -800), Err(TimeoutError::GuardPosition));
    }

    proptest! {
        /// Whatever the market does between legs, a full cut-and-restore never
        /// leaves the position larger than it was just before the cut, and the
        /// restore never adds more than the cut removed.
        #[test]
        fn restore_never_exceeds_pre_cut_exposure(
            position in 1i64..1_000_000,
            cut in 1u64..1_000_000,
            restore_cap_frac in 0u64..=100,
            fill_frac in 1u64..=100,
            drift in -500_000i64..500_000,
            short in any::<bool>(),
        ) {
            let sign = if short { -1 } else { 1 };
            let cut = cut.min(position as u64);
            let mut play = Play::zeroed();
            play.discriminator = PLAY_DISCRIMINATOR;
            play.status = PlayStatus::Armed as u8;
            play.side = if short { PositionSide::Short } else { PositionSide::Long } as u8;
            play.cut_base_lots = cut;
            play.restore_base_lots = cut * restore_cap_frac / 100;
            let before = sign * position;
            let planned = plan_cut(&play, before).unwrap();
            prop_assert!(planned <= cut && planned <= position as u64);
            let filled = (planned * fill_frac / 100).max(1);
            let after_cut = before - sign * filled as i64;
            let side = play.side().unwrap();
            let removed = measure_reduction(side, before, after_cut).unwrap();
            prop_assert_eq!(removed, filled);
            play.status = PlayStatus::Cut as u8;
            play.position_before_cut = before;
            play.removed_base_lots = removed;
            // The trader may trade by hand between the legs.
            let current = after_cut + sign * drift;
            if let Ok(size) = plan_restore(&play, current) {
                prop_assert!(size <= removed);
                prop_assert!(size <= play.restore_base_lots);
                let after_restore = current + sign * size as i64;
                prop_assert!(after_restore.unsigned_abs() <= before.unsigned_abs());
                prop_assert_eq!(PositionSide::of(after_restore), Some(side));
            }
        }
    }
}
