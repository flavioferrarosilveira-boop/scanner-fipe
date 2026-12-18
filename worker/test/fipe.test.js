import test from "node:test";
import assert from "node:assert/strict";
import { pickBrand, rankModels, pickYear, parsePrice } from "../src/fipe.js";

const brands = [
  { code: "59", name: "VW - VolksWagen" }, { code: "23", name: "GM - Chevrolet" },
  { code: "21", name: "Fiat" }, { code: "56", name: "Toyota" }, { code: "39", name: "Mercedes-Benz" },
];

test("marca", () => {
  assert.equal(pickBrand(brands, "Volkswagen").code, "59");
  assert.equal(pickBrand(brands, "VW - VolksWagen").code, "59");
  assert.equal(pickBrand(brands, "Chevrolet").code, "23");
  assert.equal(pickBrand(brands, "Mercedes-Benz").code, "39");
  assert.equal(pickBrand(brands, "Tesla"), null);
});

test("modelo e versão", () => {
  const models = [
    { code: "1", name: "Polo 1.0 Flex 12V 5p" },
    { code: "2", name: "T-Cross Highline 1.4 TSI Flex Aut." },
    { code: "3", name: "T-Cross 1.0 TSI Flex 5p Aut." },
    { code: "4", name: "T-Cross Comfortline 1.0 TSI Flex Aut." },
    { code: "5", name: "Taos Highline 1.4 TSI Flex Aut." },
  ];
  const r = rankModels(models, "T-Cross", "Highline 1.4 TSI", ["Aut."]);
  assert.equal(r[0].code, "2");
  assert.ok(!r.find((m) => m.code === "1"));
  const c = rankModels([{ code: "9", name: "Corolla Cross XRE 2.0 16V Flex Aut." }, { code: "8", name: "Corolla XEi 2.0 Flex 16V Aut." }], "Corolla Cross", "XRE 2.0", []);
  assert.equal(c[0].code, "9");
});

test("ano", () => {
  const years = [{ code: "32000-1", name: "Zero KM" }, { code: "2023-1", name: "2023 Gasolina" }, { code: "2021-1", name: "2021 Gasolina" }, { code: "2021-3", name: "2021 Diesel" }];
  assert.equal(pickYear(years, 2021, "Flex").code, "2021-1");
  assert.equal(pickYear(years, 2021, "Diesel").code, "2021-3");
  assert.equal(pickYear(years, 2022, "Flex").code, "2023-1");
});

test("preço", () => assert.equal(parsePrice("R$ 105.432,00"), 105432));
