import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import type { Scenario } from "./scenarios/index.ts";

/** Error messages for `value` against `schema`; empty when valid. */
export function schemaErrors(schema: TSchema, value: unknown): string[] {
  return Value.Check(schema, value)
    ? []
    : Value.Errors(schema, value).map((e) => `${e.instancePath || "/"} ${e.message}`);
}

/** Errors of `detail` against the scenario's detail schema, with paths under `/detail`. */
export function detailErrors(scenario: Scenario, detail: unknown): string[] {
  return schemaErrors(scenario.detailSchema, detail).map((e) => `/detail${e.startsWith("/ ") ? e.slice(1) : e}`);
}
