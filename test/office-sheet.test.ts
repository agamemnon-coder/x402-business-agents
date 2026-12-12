// Purser Office, the sheet engine (appliance/workstation/src/office/sheet.ts): formulas parsed, never run as code;
// references, ranges and functions; errors as values (division by zero, a cycle, an unknown function, a bad formula);
// CSV export defuses anything that would start a formula in another program.
import { describe, expect, it } from "vitest";
import { evaluate, show, toCsv } from "../appliance/workstation/src/office/sheet.js";

const v = (cells: Record<string, string>, at: string) => show(evaluate(cells)[at] ?? "");

describe("the sheet engine", () => {
  it("numbers, operators, precedence and parentheses", () => {
    expect(v({ A1: "=1+2*3" }, "A1")).toBe("7");
    expect(v({ A1: "=(1+2)*3" }, "A1")).toBe("9");
    expect(v({ A1: "=2^3^2" }, "A1")).toBe("512");
    expect(v({ A1: "=-A2+10", A2: "4" }, "A1")).toBe("6");
    expect(v({ A1: "=0.1+0.2" }, "A1")).toBe("0.3");
  });

  it("references, ranges and functions", () => {
    const cells = { A1: "10", A2: "20", A3: "30", B1: "=SUM(A1:A3)", B2: "=AVERAGE(A1:A3)", B3: "=MAX(A1:A3)-MIN(A1:A3)", B4: "=COUNT(A1:A3,\"x\")", B5: "=ROUND(2/3,2)", B6: "=IF(B1>50,\"big\",\"small\")", B7: "=\"Total: \"&B1", B8: "=$A$1*2" };
    const e = evaluate(cells);
    expect([show(e.B1!), show(e.B2!), show(e.B3!), show(e.B4!), show(e.B5!), show(e.B6!), show(e.B7!), show(e.B8!)]).toEqual(["60", "20", "20", "3", "0.67", "big", "Total: 60", "20"]);
  });

  it("errors are values: division by zero, a cycle, an unknown function, a bad formula, a bad reference", () => {
    expect(v({ A1: "=1/0" }, "A1")).toBe("#DIV/0!");
    const c = evaluate({ A1: "=B1+1", B1: "=A1+1" });
    expect(show(c.A1!)).toBe("#CYCLE!"); expect(show(c.B1!)).toBe("#CYCLE!");
    expect(v({ A1: "=EXEC(1)" }, "A1")).toBe("#NAME?");
    expect(v({ A1: "=1+" }, "A1")).toBe("#PARSE!");
    expect(v({ A1: "=A1000" }, "A1")).toBe("#PARSE!");
    expect(v({ A1: "=1+A2", A2: "=1/0" }, "A1")).toBe("#DIV/0!");
  });

  it("nothing typed runs as code", () => {
    for (const evil of ["=constructor.constructor(\"return process\")()", "=__proto__", "=require(\"fs\")", "=A1;process.exit()", "=`x`"]) {
      expect(show(evaluate({ A1: evil }).A1!)).toMatch(/^#(PARSE|NAME)/);
    }
  });

  it("CSV of the values; a cell that would start a formula elsewhere is defused", () => {
    const csv = toCsv({ A1: "Name", B1: "Amount", A2: "=\"=HYPERLINK(1)\"", B2: "-5", A3: "@SUM(1)", B3: "=2*3", C3: "a,\"b\"" });
    expect(csv.split("\r\n")).toEqual(["Name,Amount,", "'=HYPERLINK(1),'-5,", "'@SUM(1),6,\"a,\"\"b\"\"\"", ""]);
  });

  it("an empty sheet is an empty CSV", () => {
    expect(toCsv({})).toBe("");
  });

  it("statistics, conditions and text: MEDIAN, STDEV, SUMIF, COUNTIF, AVERAGEIF, IFERROR, MOD, TEXT, LEFT, TRIM", () => {
    const c = { A1: "3", A2: "9", A3: "6", A4: "12", B1: "paid", B2: "open", B3: "paid", B4: "open",
      C1: "=MEDIAN(A1:A4)", C2: "=ROUND(STDEV(A1:A4),3)", C3: "=SUMIF(B1:B4,\"paid\",A1:A4)", C4: "=COUNTIF(A1:A4,\">5\")", C5: "=AVERAGEIF(A1:A4,\"<>9\")",
      C6: "=IFERROR(1/0,\"none\")", C7: "=MOD(-7,3)", C8: "=TEXT(2/3,2)", C9: "=LEFT(\"Purser\",3)&RIGHT(\"Purser\",2)", C10: "=TRIM(\"  a   b \")", C11: "=PRODUCT(A1:A2)", C12: "=SQRT(-1)" };
    const e = evaluate(c);
    expect(["C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8", "C9", "C10", "C11", "C12"].map((k) => show(e[k]!))).toEqual(["7.5", "3.873", "9", "3", "7", "none", "2", "0.67", "Purer", "a b", "27", "#VALUE!"]);
  });
});
