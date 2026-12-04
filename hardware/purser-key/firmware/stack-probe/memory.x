/* QEMU mps2-an505 (Arm SSE-200, Cortex-M33), secure aliases: code in SSRAM1, data in SSRAM2 (2 MiB). */
MEMORY
{
  FLASH : ORIGIN = 0x10000000, LENGTH = 4M
  RAM   : ORIGIN = 0x38000000, LENGTH = 2M
}
