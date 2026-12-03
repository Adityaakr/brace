//! Instruction wire format: one tag byte, then a fixed little-endian `Pod`
//! struct. No Borsh, no allocation: the program copies the struct out of the
//! (unaligned) instruction data in one read.

use bytemuck::{Pod, Zeroable};

use crate::error::TimeoutError;
use crate::policy::ArmArgs;

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tag {
    /// Owner stores a play. Accounts: see `processor::arm`.
    Arm = 0,
    /// Anyone cranks the reduce-only cut once the trigger holds.
    Cut = 1,
    /// Anyone cranks the bounded restore after the window.
    Restore = 2,
    /// Owner withdraws the play at any time and takes its lamports back.
    Cancel = 3,
    /// Anyone closes a finished or expired play; lamports go to the owner.
    Close = 4,
    /// Stateless check for pre-signed (path B) transactions.
    Guard = 5,
}

impl Tag {
    pub fn from_u8(value: u8) -> Option<Self> {
        match value {
            0 => Some(Self::Arm),
            1 => Some(Self::Cut),
            2 => Some(Self::Restore),
            3 => Some(Self::Cancel),
            4 => Some(Self::Close),
            5 => Some(Self::Guard),
            _ => None,
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable, PartialEq, Eq)]
pub struct ArmData {
    pub play_id: u64,
    pub cut_base_lots: u64,
    pub restore_base_lots: u64,
    pub window_start: i64,
    pub window_end: i64,
    pub cut_limit_ticks: u64,
    pub restore_limit_ticks: u64,
    pub tip_per_leg_lamports: u64,
    pub lead_secs: u32,
    pub restore_grace_secs: u32,
    pub attester: [u8; 32],
    pub trigger: u8,
    pub play_bump: u8,
    pub delegate_bump: u8,
    pub _pad: [u8; 5],
}
const _: () = assert!(core::mem::size_of::<ArmData>() == 112);

impl ArmData {
    pub fn args(&self) -> ArmArgs {
        ArmArgs {
            play_id: self.play_id,
            cut_base_lots: self.cut_base_lots,
            restore_base_lots: self.restore_base_lots,
            window_start: self.window_start,
            window_end: self.window_end,
            lead_secs: self.lead_secs,
            restore_grace_secs: self.restore_grace_secs,
            cut_limit_ticks: self.cut_limit_ticks,
            restore_limit_ticks: self.restore_limit_ticks,
            tip_per_leg_lamports: self.tip_per_leg_lamports,
            trigger: self.trigger,
            attester: self.attester,
        }
    }
}

/// Shared by `Cut` and `Restore`.
#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable, PartialEq, Eq)]
pub struct CrankData {
    /// Optional tighter price bound from the keeper (0 = none).
    pub keeper_limit_ticks: u64,
    pub global_trader_index_count: u8,
    pub active_trader_buffer_count: u8,
    pub _pad: [u8; 6],
}
const _: () = assert!(core::mem::size_of::<CrankData>() == 16);

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable, PartialEq, Eq)]
pub struct GuardData {
    pub not_before: i64,
    pub not_after: i64,
    pub min_abs_base_lots: u64,
    pub max_abs_base_lots: u64,
    pub asset_id: u32,
    /// `PositionSide`.
    pub side: u8,
    pub _pad: [u8; 3],
}
const _: () = assert!(core::mem::size_of::<GuardData>() == 40);

/// Copy a `Pod` payload out of possibly unaligned instruction data. The
/// payload must be exactly `size_of::<T>()` bytes.
pub fn read_payload<T: Pod>(data: &[u8]) -> Result<T, TimeoutError> {
    if data.len() != core::mem::size_of::<T>() {
        return Err(TimeoutError::InvalidInstruction);
    }
    Ok(bytemuck::pod_read_unaligned(data))
}

/// Encode an instruction (used by tests and off-chain Rust clients).
#[cfg(not(target_os = "solana"))]
pub fn encode<T: Pod>(tag: Tag, payload: &T) -> Vec<u8> {
    let bytes = bytemuck::bytes_of(payload);
    let mut out = Vec::with_capacity(1 + bytes.len());
    out.push(tag as u8);
    out.extend_from_slice(bytes);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn payloads_round_trip_and_reject_wrong_lengths() {
        let crank = CrankData {
            keeper_limit_ticks: 42,
            global_trader_index_count: 1,
            active_trader_buffer_count: 2,
            _pad: [0; 6],
        };
        let data = encode(Tag::Cut, &crank);
        assert_eq!(data[0], Tag::Cut as u8);
        assert_eq!(read_payload::<CrankData>(&data[1..]), Ok(crank));
        assert_eq!(
            read_payload::<CrankData>(&data[2..]),
            Err(TimeoutError::InvalidInstruction)
        );
        assert_eq!(Tag::from_u8(6), None);
    }
}
