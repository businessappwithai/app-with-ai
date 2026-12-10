/**
 * The catalogue holds what was asked of it before anything runs against the application:
 * at least 100 of each, every name unique, every table, column and state real.
 */

import { describe, expect, test } from "bun:test";
import { entities } from "../setup/app";
import {
  CRUD_HOSTS,
  EDGE_FLOW_TABLES,
  FLOW_TABLES,
  PRESS_TABLES,
  columnsOf,
  machineOf,
  statesOf,
} from "../setup/columns";
import { RULE_SCENARIOS } from "./rules";
import { FLOW_SCENARIOS, flowShard } from "./status-flows";
import { WORKFLOW_SCENARIOS } from "./workflows";

const tables = new Set(entities.map((e) => e.tableName));

describe("catalogue", () => {
  test("at least 100 business rules, 100 workflows and 100 status flows", () => {
    expect(RULE_SCENARIOS.length).toBeGreaterThanOrEqual(100);
    expect(WORKFLOW_SCENARIOS.length).toBeGreaterThanOrEqual(100);
    expect(FLOW_SCENARIOS.length).toBeGreaterThanOrEqual(100);
  });

  test("every scenario id is unique across all three", () => {
    const ids = [...RULE_SCENARIOS, ...WORKFLOW_SCENARIOS, ...FLOW_SCENARIOS].map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("rules and workflows land on many tables, not a few", () => {
    expect(new Set(RULE_SCENARIOS.map((s) => s.table)).size).toBeGreaterThanOrEqual(25);
    expect(new Set(WORKFLOW_SCENARIOS.map((s) => s.table)).size).toBeGreaterThanOrEqual(25);
    expect(new Set(FLOW_SCENARIOS.map((s) => s.table)).size).toBeGreaterThanOrEqual(30);
  });

  test("every table is one the hospital model declares, with somewhere to put a marker", () => {
    for (const s of [...RULE_SCENARIOS, ...WORKFLOW_SCENARIOS]) {
      expect(tables.has(s.table)).toBe(true);
      const { marker, effect } = columnsOf(s.table);
      expect(marker).not.toBe(effect);
    }
  });

  test("the machine tables are split, never shared", () => {
    const all = [...PRESS_TABLES, ...EDGE_FLOW_TABLES, ...FLOW_TABLES];
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(51);
    for (const table of FLOW_TABLES) expect(CRUD_HOSTS).not.toContain(table);
    for (const table of EDGE_FLOW_TABLES) expect(CRUD_HOSTS).not.toContain(table);
  });

  test("every flow keeps every state of the model's machine and draws only real states", () => {
    for (const flow of FLOW_SCENARIOS) {
      const states = statesOf(machineOf(flow.table));
      const drawn = new Set(flow.edges.flatMap((e) => [e.from, e.to]));
      expect([...drawn].sort()).toEqual([...states].sort());
      expect(flow.initial).toBe(machineOf(flow.table).initial);
    }
  });

  test("every walk follows drawn edges from the first state to the last", () => {
    for (const flow of FLOW_SCENARIOS) {
      for (const walk of flow.walks) {
        let at = flow.initial;
        for (const move of walk.moves) {
          expect(flow.edges).toContainEqual(move);
          expect(move.from).toBe(at);
          at = move.to;
        }
        expect(at).toBe(flow.terminal);
      }
    }
  });

  test("no state leaves two edges with one event name", () => {
    for (const flow of FLOW_SCENARIOS) {
      const keys = flow.edges.map((e) => `${e.from}:${e.event}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  test("the four shards cover every flow exactly once", () => {
    const shards = [0, 1, 2, 3].flatMap((i) => flowShard(i, 4).map((f) => f.id));
    expect(shards.sort()).toEqual(FLOW_SCENARIOS.map((f) => f.id).sort());
  });

  test("ten flows carry a move grant between two roles that can read the record", () => {
    const granted = FLOW_SCENARIOS.filter((f) => f.grant);
    expect(granted.length).toBe(10);
    for (const f of granted) expect(f.grant!.granted).not.toBe(f.grant!.denied);
  });
});
