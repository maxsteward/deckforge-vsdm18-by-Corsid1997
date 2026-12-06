/**
 * Identify a plugin entry from the first bytes of the file.
 * Used to warn about native binaries the WebSocket shim cannot patch,
 * and about Mac binaries that are not arm64.
 */

function machArch(cputype) {
  const type = cputype & 0xff;
  const abi64 = (cputype & 0x01000000) !== 0;
  if (type === 7) return abi64 ? "x86_64" : "x86";
  if (type === 12) return abi64 ? "arm64" : "arm";
  return `cpu-${cputype >>> 0}`;
}

function appleSilicon(arch) {
  return String(arch)
    .split("+")
    .includes("arm64");
}

/**
 * @param {Buffer | Uint8Array} bytes
 */
export function describeBinary(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buf.length < 4) return { kind: "unknown", arch: "unknown", runnableOnAppleSilicon: false };

  if (buf[0] === 0x4d && buf[1] === 0x5a) {
    return { kind: "pe", arch: "windows", runnableOnAppleSilicon: false };
  }

  if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
    const elfClass = buf[4];
    const elfData = buf[5];
    let arch = "elf";
    if (buf.length >= 20 && (elfClass === 1 || elfClass === 2)) {
      const machine = elfData === 2 ? buf.readUInt16BE(18) : buf.readUInt16LE(18);
      arch = { 0x3e: "x86_64", 0xb7: "arm64", 0x28: "arm", 0x03: "x86" }[machine] || `elf-${machine}`;
    }
    return { kind: "elf", arch, runnableOnAppleSilicon: arch === "arm64" };
  }

  if (buf[0] === 0x23 && buf[1] === 0x21) {
    return { kind: "script", arch: "script", runnableOnAppleSilicon: true };
  }

  const magicLE = buf.readUInt32LE(0);
  const magicBE = buf.readUInt32BE(0);
  const macho64LE = magicLE === 0xfeedfacf;
  const macho32LE = magicLE === 0xfeedface;
  const macho64BE = magicBE === 0xfeedfacf;
  const macho32BE = magicBE === 0xfeedface;
  if (macho64LE || macho32LE || macho64BE || macho32BE) {
    const little = macho64LE || macho32LE;
    const cputype = little ? buf.readInt32LE(4) : buf.readInt32BE(4);
    const arch = machArch(cputype);
    return { kind: "macho", arch, runnableOnAppleSilicon: appleSilicon(arch) };
  }

  if (magicBE === 0xcafebabe || magicBE === 0xbebafeca) {
    const little = magicBE === 0xbebafeca;
    const count = little ? buf.readUInt32LE(4) : buf.readUInt32BE(4);
    const archs = [];
    for (let index = 0; index < count; index += 1) {
      const offset = 8 + index * 20;
      if (offset + 4 > buf.length) break;
      const cputype = little ? buf.readInt32LE(offset) : buf.readInt32BE(offset);
      archs.push(machArch(cputype));
    }
    const arch = archs.join("+") || "unknown";
    return { kind: "macho-fat", arch, runnableOnAppleSilicon: appleSilicon(arch) };
  }

  return { kind: "unknown", arch: "unknown", runnableOnAppleSilicon: false };
}
