import assert from "node:assert/strict";
import { test } from "node:test";
import { newSession } from "@bashmati/core";
import { loadProvider } from "./provider.ts";

test("new sessions default to GPT-6.3 Astra without a model setting", async (t) => {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    OPENAI_API_KEY: "fixture-key",
  };
  delete env.BASHMATI_MODEL;
  delete env.BASHMATI_EFFORT;
  t.mock.property(process, "env", env);

  const { name, provider } = await loadProvider({}, undefined);
  assert.equal(name, "openai");
  assert.equal(provider.model, "gpt-6.3-astra");
  assert.equal(provider.effort, "medium");
});

test("explicit model choices override the configured model", async (t) => {
  t.mock.property(process, "env", {
    ...process.env,
    OPENAI_API_KEY: "fixture-key",
    ANTHROPIC_API_KEY: "fixture-key",
    BASHMATI_MODEL: "sol",
    BASHMATI_EFFORT: "medium",
  });

  const configured = await loadProvider({}, undefined);
  assert.equal(configured.provider.model, "gpt-6.2-sol");

  const explicit = await loadProvider({ model: "opus" }, undefined);
  assert.equal(explicit.name, "anthropic");
  assert.equal(explicit.provider.model, "claude-opus-5-5");
});

test("resumed sessions keep their saved model and effort", async (t) => {
  t.mock.property(process, "env", {
    ...process.env,
    ANTHROPIC_API_KEY: "fixture-key",
    BASHMATI_MODEL: "astra",
  });

  const saved = {
    ...newSession(process.cwd(), "anthropic"),
    model: "claude-opus-5-5",
    effort: "low",
  };
  const { name, provider } = await loadProvider({}, saved);
  assert.equal(name, "anthropic");
  assert.equal(provider.model, saved.model);
  assert.equal(provider.effort, saved.effort);
});
