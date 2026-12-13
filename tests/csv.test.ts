import { describe, expect, it } from "vitest";
import { csvCell, csvDateTime, csvLine, csvMoney, STATUS_LABEL } from "@/lib/csv";

describe("csvCell", () => {
  it("sempre entrega o campo entre aspas", () => {
    expect(csvCell("Corte")).toBe('"Corte"');
    expect(csvCell(42)).toBe('"42"');
  });

  it("duplica aspas internas", () => {
    expect(csvCell('Toalha "premium"')).toBe('"Toalha ""premium"""');
  });

  it("mantém ponto e vírgula e quebras dentro do campo", () => {
    expect(csvCell("a;b")).toBe('"a;b"');
    expect(csvCell("linha1\nlinha2")).toBe('"linha1\nlinha2"');
  });

  it("neutraliza fórmula iniciada por = + - @", () => {
    expect(csvCell("=1+1")).toBe(`"'=1+1"`);
    expect(csvCell("+55 47")).toBe(`"'+55 47"`);
    expect(csvCell("@import")).toBe(`"'@import"`);
  });

  it("trata nulo e indefinido como vazio", () => {
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
  });
});

describe("csvMoney", () => {
  it("usa vírgula decimal e duas casas", () => {
    expect(csvMoney(7990)).toBe("79,90");
    expect(csvMoney(100000)).toBe("1000,00");
    expect(csvMoney(0)).toBe("0,00");
  });
});

describe("csvDateTime", () => {
  it("formata no fuso de São Paulo", () => {
    const text = csvDateTime(new Date("2026-12-12T12:30:00Z")).replace(/\u00a0/g, " ");
    expect(text).toBe("12/12/2026, 09:30");
  });

  it("devolve vazio para data ausente", () => {
    expect(csvDateTime(null)).toBe("");
  });
});

describe("csvLine", () => {
  it("junta campos com ponto e vírgula", () => {
    expect(csvLine(["A", 1, null])).toBe('"A";"1";""');
  });
});

describe("STATUS_LABEL", () => {
  it("traduz os status usados nas exportações", () => {
    expect(STATUS_LABEL.CONCLUIDO).toBe("Concluído");
    expect(STATUS_LABEL.NAO_COMPARECEU).toBe("Não compareceu");
  });
});
