//! # Brace Timeout
//!
//! A Phoenix perps play that cuts a position's size for a scheduled event and
//! puts it back afterwards, enforced on-chain.
//!
//! The trader arms a play and, in the same transaction, grants this play's
//! delegate PDA Phoenix's position-authority permission with an expiry at the
//! restore deadline and two signer actions. Phoenix cannot narrow that grant
//! by market, size, side or reduce-only; this program does (see [`policy`]):
//! it only ever signs a reduce-only cut on the armed market inside the window,
//! and a restore bounded by what the cut removed, after it.
//!
//! Instructions: `arm`, `cut` and `restore` (permissionless keeper cranks,
//! tipped), `cancel`, `close`, and a stateless `guard` for the pre-signed
//! fallback path. See `docs/TIMEOUT.md` in the repository.

pub mod error;
pub mod instruction;
pub mod policy;
pub mod processor;
pub mod state;

pinocchio_pubkey::declare_id!("tmoX8b9HAnmzmJo936Khr4JMJ2QQFkeKBFgbVifDG82");

#[cfg(not(feature = "no-entrypoint"))]
mod entrypoint {
    use pinocchio::account_info::AccountInfo;
    use pinocchio::pubkey::Pubkey;
    use pinocchio::{ProgramResult, entrypoint};

    entrypoint!(process_instruction);

    pub fn process_instruction(
        program_id: &Pubkey,
        accounts: &[AccountInfo],
        instruction_data: &[u8],
    ) -> ProgramResult {
        crate::processor::process(program_id, accounts, instruction_data)
    }
}
