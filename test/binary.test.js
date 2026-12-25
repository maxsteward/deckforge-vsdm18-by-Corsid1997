import assert from "node:assert/strict";
import test from "node:test";
import { describeBinary } from "../src/binary.js";

test("identifies Mach-O, fat, PE, and script headers", () => {
  const arm64 = Buffer.alloc(32);
  arm64.writeUInt32LE(0xfeedfacf, 0);
  arm64.writeInt32LE(0x0100000c, 4);
  assert.equal(describeBinary(arm64).kind, "macho");
  assert.equal(describeBinary(arm64).arch, "arm64");
  assert.equal(describeBinary(arm64).runnableOnAppleSilicon, true);

  const fat = Buffer.alloc(8 + 20);
  fat.writeUInt32BE(0xcafebabe, 0);
  fat.writeUInt32BE(1, 4);
  fat.writeInt32BE(0x01000007, 8);
  const fatInfo = describeBinary(fat);
  assert.equal(fatInfo.kind, "macho-fat");
  assert.equal(fatInfo.arch, "x86_64");
  assert.equal(fatInfo.runnableOnAppleSilicon, false);

  assert.equal(describeBinary(Buffer.from("MZ\0\0")).kind, "pe");
  assert.equal(describeBinary(Buffer.from("#!/bin/sh\n")).kind, "script");
});
