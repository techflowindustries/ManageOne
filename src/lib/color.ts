/**
 * Helpers puros de cor para personalização da empresa (sem banco).
 */

export const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** Aceita apenas hexadecimal #RRGGBB; devolve minúsculo ou null. */
export function normalizeHexColor(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!HEX_COLOR_PATTERN.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

/**
 * Escolhe texto legível (branco ou tinta escura) para um fundo hexadecimal,
 * usando luminância percebida simples. Cor inválida assume texto branco.
 */
export function readableTextOn(hex: string | null | undefined): "#ffffff" | "#0b1b33" {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return "#ffffff";
  const red = parseInt(normalized.slice(1, 3), 16);
  const green = parseInt(normalized.slice(3, 5), 16);
  const blue = parseInt(normalized.slice(5, 7), 16);
  const luminance = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
  return luminance > 0.62 ? "#0b1b33" : "#ffffff";
}
