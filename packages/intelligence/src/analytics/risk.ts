import type { AssetRecord } from "@axior/asset-registry";
import type { MintInfo } from "@axior/solana/token2022";
import { finding, toNum, type Finding, type SourceRef } from "../envelope";

export type CheckStatus = "PASS" | "INFO" | "ISSUER_CONTROL" | "WARN" | "RISK" | "UNKNOWN";
export interface RiskCheck { id: string; label: string; status: CheckStatus; detail: string; source: string }

const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

/**
 * Native token-security checks from the on-chain mint plus CoinGecko context.
 * Regulated-RWA issuer controls (freeze, permanent delegate, pause on a disclosed issuer's tokenized security) are classified
 * ISSUER_CONTROL, not RISK; the same controls on a speculative token without a disclosed issuer are WARN/RISK.
 */
export function tokenSecurity(input: {
  subject: string; asset: Pick<AssetRecord, "categories" | "issuerId" | "tokenProgram" | "mint"> | null; mint: MintInfo | null; mintOwner: string | null;
  issuerName?: string | null; cgInfo?: any | null; top10Pct?: number | null; reserveUsd?: number | null; sources: SourceRef[];
}): Finding {
  const { mint, asset } = input;
  const regulated = !!asset?.issuerId && !!asset?.categories.includes("TOKENIZED_SECURITY");
  const issuerNote = regulated ? `disclosed issuer ${input.issuerName ?? asset!.issuerId}` : null;
  const ctl = (present: boolean, label: string, what: string): Pick<RiskCheck, "status" | "detail"> =>
    !present ? { status: "PASS", detail: `No ${label}.` } : regulated ? { status: "ISSUER_CONTROL", detail: `${what} held by the ${issuerNote} (expected for a regulated tokenized security).` } : { status: "WARN", detail: `${what} is set and no regulated issuer is disclosed for this token.` };
  const checks: RiskCheck[] = [];
  if (!mint) checks.push({ id: "mint", label: "Mint account", status: "UNKNOWN", detail: "Mint account could not be read from Solana RPC.", source: "solana-rpc" });
  else {
    const program = input.mintOwner === TOKEN_2022 ? "Token-2022" : "SPL Token";
    checks.push({ id: "program", label: "Token program", status: "INFO", detail: `${program}${mint.extensions.length ? `; extensions: ${mint.extensions.join(", ")}` : ""}.`, source: "solana-rpc" });
    checks.push({ id: "mint_authority", label: "Mint authority", ...(mint.mintAuthority ? (regulated ? { status: "ISSUER_CONTROL", detail: `Supply can be minted by ${mint.mintAuthority} (${issuerNote}; tokens are issued against deposited shares).` } : { status: "WARN", detail: `Supply can still be minted by ${mint.mintAuthority}.` }) : { status: "PASS", detail: "Mint authority revoked: supply is fixed." }), source: "solana-rpc" } as RiskCheck);
    checks.push({ id: "freeze_authority", label: "Freeze authority", ...ctl(!!mint.freezeAuthority, "freeze authority", `Freeze authority (${mint.freezeAuthority ?? ""})`), source: "solana-rpc" });
    checks.push({ id: "permanent_delegate", label: "Permanent delegate", ...(mint.permanentDelegate ? (regulated ? { status: "ISSUER_CONTROL", detail: `Permanent delegate ${mint.permanentDelegate} can move or burn any holder's tokens (${issuerNote}; used for regulatory recovery).` } : { status: "RISK", detail: `Permanent delegate ${mint.permanentDelegate} can move or burn any holder's tokens and no regulated issuer is disclosed.` }) : { status: "PASS", detail: "No permanent delegate." }), source: "solana-rpc" } as RiskCheck);
    checks.push({ id: "transfer_hook", label: "Transfer hook", ...(mint.transferHookProgram ? (regulated ? { status: "ISSUER_CONTROL", detail: `Transfers call program ${mint.transferHookProgram} (${issuerNote}).` } : { status: "WARN", detail: `Every transfer calls program ${mint.transferHookProgram}, which can block or alter transfers.` }) : (mint.extensions.includes("TransferHook") ? { status: regulated ? "ISSUER_CONTROL" : "INFO", detail: "Transfer-hook extension present with no hook program set; its authority could set one later." } : { status: "PASS", detail: "No transfer hook." })), source: "solana-rpc" } as RiskCheck);
    const fee = mint.transferFee;
    checks.push({ id: "transfer_fee", label: "Transfer fee", ...(fee ? (fee.newerBps > 0 || fee.olderBps > 0 ? { status: regulated ? "ISSUER_CONTROL" : "WARN", detail: `Transfer fee ${fee.newerBps} bps (max ${fee.newerMaxFee} base units) from epoch ${fee.newerEpoch}; previous ${fee.olderBps} bps. Fee authority ${fee.authority ?? "none"}.` } : { status: fee.authority ? "INFO" : "PASS", detail: `Transfer-fee extension present at 0 bps${fee.authority ? `; authority ${fee.authority} can raise it` : ""}.` }) : { status: "PASS", detail: "No transfer-fee extension." }), source: "solana-rpc" } as RiskCheck);
    checks.push({ id: "pausable", label: "Pausable", ...(mint.pausable ? (mint.pausable.paused ? { status: "RISK", detail: "Token is currently PAUSED: transfers are halted." } : { ...ctl(true, "pause", `Pause authority (${mint.pausable.authority ?? "none"})`) }) : { status: "PASS", detail: "Not pausable." }), source: "solana-rpc" } as RiskCheck);
    if (mint.defaultAccountState === 2) checks.push({ id: "default_frozen", label: "Default account state", ...ctl(true, "", "New token accounts start frozen (allow-list)"), source: "solana-rpc" });
    if (mint.closeAuthority) checks.push({ id: "close_authority", label: "Mint close authority", status: regulated ? "ISSUER_CONTROL" : "INFO", detail: `Mint can be closed by ${mint.closeAuthority} once supply is zero.`, source: "solana-rpc" });
    if (mint.nonTransferable) checks.push({ id: "non_transferable", label: "Non-transferable", status: "RISK", detail: "Token cannot be transferred.", source: "solana-rpc" });
    if (mint.scaledUiAmount) checks.push({ id: "scaled_ui", label: "Scaled UI amount", status: "INFO", detail: `Displayed balances are raw × ${mint.scaledUiAmount.multiplier} (corporate actions such as dividends reinvested).`, source: "solana-rpc" });
  }
  if (asset && regulated) checks.push({ id: "issuer", label: "Issuer identity", status: "INFO", detail: `Issued by ${input.issuerName ?? asset.issuerId}; holder eligibility and transfer restrictions follow the issuer's terms.`, source: "axior-registry" });
  else if (asset) checks.push({ id: "issuer", label: "Issuer identity", status: "INFO", detail: "No issuer disclosed in the AXIOR registry (typical for native crypto tokens).", source: "axior-registry" });
  const cg = input.cgInfo?.data?.attributes ?? null;
  checks.push({ id: "honeypot", label: "Honeypot check", status: "UNKNOWN", detail: `CoinGecko reports is_honeypot = "${cg?.is_honeypot ?? "n/a"}" for Solana tokens (not evaluated on Solana). AXIOR does not simulate transfers inside Intelligence (read-only); a sell route is checked by the pre-trade quote.`, source: "coingecko" });
  const gt = toNum(cg?.gt_score);
  if (gt != null) checks.push({ id: "gt_score", label: "GeckoTerminal score", status: "INFO", detail: `GT score ${gt.toFixed(1)}/100 (pool, transactions, creation, info, holders sub-scores). A high score is a data-completeness and activity measure, not a safety guarantee.`, source: "coingecko" });
  if (input.top10Pct != null) checks.push({ id: "concentration", label: "Holder concentration", status: input.top10Pct > 70 ? "WARN" : "INFO", detail: `Top 10 holders own ${input.top10Pct.toFixed(1)}% (includes exchange, pool and protocol vaults).`, source: "coingecko" });
  if (input.reserveUsd != null) checks.push({ id: "liquidity", label: "DEX liquidity", status: input.reserveUsd < 50_000 ? "WARN" : "INFO", detail: `$${Math.round(input.reserveUsd).toLocaleString("en-US")} in top-pool reserves.`, source: "coingecko" });
  const counts = Object.fromEntries((["RISK", "WARN", "ISSUER_CONTROL", "UNKNOWN", "INFO", "PASS"] as CheckStatus[]).map((s) => [s, checks.filter((c) => c.status === s).length]));
  return finding({
    kind: "risk.token_security", subject: input.subject, title: "Token security", value: { regulatedIssuer: regulated, counts, checks }, availability: mint ? "AVAILABLE" : "PARTIAL", sources: input.sources,
    method: "Decoded on-chain mint (SPL / Token-2022 base + TLV extensions incl. TransferFeeConfig) via read-only RPC; issuer from the AXIOR verified registry; GT score, honeypot field and holder buckets from CoinGecko token info.",
    caveats: ["No overall 'safe' score is given: checks are independent facts.", "Unknown means not evaluated, not safe."],
    table: { columns: ["Check", "Status", "Detail"], rows: checks.map((c) => [c.label, c.status, c.detail]) },
    summary: `${counts.RISK} risk, ${counts.WARN} warning, ${counts.ISSUER_CONTROL} issuer control, ${counts.UNKNOWN} unknown`,
  });
}
