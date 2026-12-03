//! On-chain play account. Fixed-size, `repr(C)`, zero-copy (bytemuck), so the
//! program never deserializes or allocates to read or update it.

use bytemuck::{Pod, Zeroable};

/// First 8 bytes of every play account.
pub const PLAY_DISCRIMINATOR: [u8; 8] = *b"brcplay1";
pub const PLAY_VERSION: u8 = 1;

pub const PLAY_SEED: &[u8] = b"play";
pub const DELEGATE_SEED: &[u8] = b"delegate";

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlayStatus {
    /// Stored, waiting for the clock.
    Armed = 1,
    /// The reduce-only cut filled; waiting for the window to end.
    Cut = 2,
    /// The bounded restore filled. Terminal.
    Restored = 3,
}

impl PlayStatus {
    pub fn from_u8(value: u8) -> Option<Self> {
        match value {
            1 => Some(Self::Armed),
            2 => Some(Self::Cut),
            3 => Some(Self::Restored),
            _ => None,
        }
    }
}

/// Direction of the position the play protects.
#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PositionSide {
    Long = 0,
    Short = 1,
}

impl PositionSide {
    pub fn of(base_lots: i64) -> Option<Self> {
        match base_lots {
            0 => None,
            n if n > 0 => Some(Self::Long),
            _ => Some(Self::Short),
        }
    }

    pub fn from_u8(value: u8) -> Option<Self> {
        match value {
            0 => Some(Self::Long),
            1 => Some(Self::Short),
            _ => None,
        }
    }
}

/// What fires the play. Informational for receipts; enforcement comes from
/// the `FLAG_*` bits, so a trigger is only as strong as its flags.
///
/// * `Clock`: anyone may crank the cut from `window_start - lead`. No trust.
/// * `Odds`: the cut needs the play's attester to co-sign (it signs when the
///   watched odds cross the owner's line). Still bounded by window and size.
/// * `Outcome`: clock cut, but the restore needs the attester to co-sign (it
///   signs only if the event resolved as priced). If it never signs, the
///   position simply stays cut: the safe default.
#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trigger {
    Clock = 0,
    Odds = 1,
    Outcome = 2,
}

impl Trigger {
    pub fn from_u8(value: u8) -> Option<Self> {
        match value {
            0 => Some(Self::Clock),
            1 => Some(Self::Odds),
            2 => Some(Self::Outcome),
            _ => None,
        }
    }

    /// Flags the trigger implies.
    pub fn flags(self) -> u8 {
        match self {
            Self::Clock => 0,
            Self::Odds => FLAG_CUT_NEEDS_ATTESTER,
            Self::Outcome => FLAG_RESTORE_NEEDS_ATTESTER,
        }
    }
}

/// The cut leg needs the attester's signature.
pub const FLAG_CUT_NEEDS_ATTESTER: u8 = 1 << 0;
/// The restore leg needs the attester's signature.
pub const FLAG_RESTORE_NEEDS_ATTESTER: u8 = 1 << 1;

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct Play {
    pub discriminator: [u8; 8],
    pub version: u8,
    pub bump: u8,
    pub delegate_bump: u8,
    pub status: u8,
    /// `PositionSide` at arm time.
    pub side: u8,
    /// `Trigger`.
    pub trigger: u8,
    /// `FLAG_*` bits.
    pub flags: u8,
    pub _pad0: u8,
    /// Phoenix perp asset id, read from the orderbook header at arm time.
    pub asset_id: u32,
    /// Seconds before `window_start` the cut may fire (clock trigger lead).
    pub lead_secs: u32,
    /// Trader wallet (Phoenix trader-account authority) that armed the play.
    pub owner: [u8; 32],
    /// Phoenix trader account (cross or isolated subaccount) the play acts on.
    pub trader_account: [u8; 32],
    /// Phoenix orderbook (market) the play acts on.
    pub orderbook: [u8; 32],
    pub play_id: u64,
    /// Signed base lots at arm time. The restore never takes exposure past it.
    pub position_at_arm: i64,
    /// Most base lots the cut may remove.
    pub cut_base_lots: u64,
    /// Most base lots the restore may add back (never more than removed).
    pub restore_base_lots: u64,
    pub window_start: i64,
    pub window_end: i64,
    pub restore_deadline: i64,
    /// Worst price the cut accepts, in ticks (floor for a long, cap for a short).
    pub cut_limit_ticks: u64,
    /// Worst price the restore accepts, in ticks (cap for a long, floor for a short).
    pub restore_limit_ticks: u64,
    /// Lamports paid to the keeper for each leg that fills.
    pub tip_per_leg_lamports: u64,
    /// Signed base lots immediately before the cut.
    pub position_before_cut: i64,
    pub removed_base_lots: u64,
    pub restored_base_lots: u64,
    pub cut_ts: i64,
    pub restore_ts: i64,
    pub cut_slot: u64,
    pub restore_slot: u64,
    /// Key that must co-sign attested legs (zero when no leg needs it).
    pub attester: [u8; 32],
    pub _reserved: [u8; 32],
}

pub const PLAY_LEN: usize = core::mem::size_of::<Play>();
const _: () = assert!(PLAY_LEN == 320);
const _: () = assert!(PLAY_LEN.is_multiple_of(8));

impl Play {
    pub fn status(&self) -> Option<PlayStatus> {
        PlayStatus::from_u8(self.status)
    }

    pub fn side(&self) -> Option<PositionSide> {
        PositionSide::from_u8(self.side)
    }

    pub fn is_initialized(&self) -> bool {
        self.discriminator == PLAY_DISCRIMINATOR
    }
}

/// Borrow a play from account data, checking length and discriminator.
pub fn load_play(data: &[u8]) -> Option<&Play> {
    let bytes = data.get(..PLAY_LEN)?;
    let play: &Play = bytemuck::try_from_bytes(bytes).ok()?;
    play.is_initialized().then_some(play)
}

pub fn load_play_mut(data: &mut [u8]) -> Option<&mut Play> {
    let bytes = data.get_mut(..PLAY_LEN)?;
    let play: &mut Play = bytemuck::try_from_bytes_mut(bytes).ok()?;
    if play.is_initialized() {
        Some(play)
    } else {
        None
    }
}
