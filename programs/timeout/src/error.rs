//! Custom error codes. Kept stable: the TypeScript client and the keeper map
//! these numbers to messages (see `lib/timeout` in the web app).

use pinocchio::program_error::ProgramError;

#[repr(u32)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TimeoutError {
    /// Instruction data is too short or has an unknown tag.
    InvalidInstruction = 6000,
    /// The window is empty, too long, or ends in the past.
    InvalidWindow = 6001,
    /// Restore grace or clock lead exceeds the allowed bound.
    InvalidGrace = 6002,
    /// Cut size is zero, or restore cap exceeds the cut size.
    InvalidSize = 6003,
    /// A price limit of zero was supplied; plays must carry a hard bound.
    MissingPriceLimit = 6004,
    /// Unknown trigger kind.
    UnsupportedTrigger = 6005,
    /// The trader has no open position on this market.
    NoPosition = 6006,
    /// The cut leg is not open yet (before `window_start - lead`).
    TooEarly = 6007,
    /// The window (or restore deadline) has passed.
    TooLate = 6008,
    /// The play is not in the state this instruction needs.
    WrongStatus = 6009,
    /// The position flipped or closed since arming; the program will not act.
    PositionChanged = 6010,
    /// The Phoenix order filled nothing at or inside the price bound.
    NoFill = 6011,
    /// An account does not match the play or the expected program.
    AccountMismatch = 6012,
    /// The Phoenix trader account does not belong to the signer.
    WrongAuthority = 6013,
    /// Arithmetic overflow.
    Overflow = 6014,
    /// The play cannot be closed yet.
    NotClosable = 6015,
    /// The order would increase exposure past the position at arm time.
    RestoreBoundExceeded = 6016,
    /// Guard: the transaction ran outside its allowed clock window.
    GuardClock = 6017,
    /// Guard: the position is not within the expected bounds.
    GuardPosition = 6018,
    /// The play account does not hold enough lamports for the keeper tip.
    InsufficientTip = 6019,
    /// An attested leg ran without the play's attester signing.
    MissingAttester = 6020,
}

impl From<TimeoutError> for ProgramError {
    #[inline(always)]
    fn from(error: TimeoutError) -> Self {
        ProgramError::Custom(error as u32)
    }
}
