import { expect, it } from "vitest";
import { feeEstimateLamports } from "./network-fee";

const programId = "ComputeBudget111111111111111111111111111111";
const price = { programId, kind: "SetComputeUnitPrice", fields: { microLamports: "13976" } };
const limit = (units: string) => ({ programId, kind: "SetComputeUnitLimit", fields: { units } });
const system = { programId: "11111111111111111111111111111111", kind: "Transfer", fields: {} };
const other = { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", kind: "Transfer", fields: {} };

it("prices each instruction when there is no explicit limit, as in the SOL to USDC fixture", () => {
  const instructions = [price, system, other, other, other, other, other];
  expect(feeEstimateLamports({ signers: ["owner"], instructions })).toBe(19060n);
  expect(feeEstimateLamports({ signers: ["owner"], instructions: [...instructions, limit("200000")] })).toBe(7796n);
});

it("caps the unit limit, rounds priority fees upward, and charges every signature", () => {
  expect(feeEstimateLamports({ signers: ["a", "b"], instructions: [other] })).toBe(10000n);
  expect(feeEstimateLamports({ signers: ["a"], instructions: [price, limit("1")] })).toBe(5001n);
  expect(feeEstimateLamports({ signers: ["a"], instructions: [price, limit("2000000")] })).toBe(24567n);
  expect(feeEstimateLamports({ signers: ["a"], instructions: [price, ...Array(9).fill(other)] })).toBe(24567n);
});
