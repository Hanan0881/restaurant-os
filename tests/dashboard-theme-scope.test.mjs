import test from "node:test";
import assert from "node:assert/strict";
import { dashboardThemeKeys, dashboardThemeScope } from "../src/lib/dashboard-theme-scope.ts";

test("standalone Super Admin uses a separate preference", () => {
  const scope = dashboardThemeScope(null, "platform-user");
  assert.deepEqual(scope, { kind: "platform", id: "platform-user" });
  assert.deepEqual(dashboardThemeKeys(scope), {
    selection: "platform-theme:platform-user",
    customs: "platform-themes:platform-user",
  });
});

test("an open workspace takes precedence and closing restores the platform key", () => {
  const platform = dashboardThemeScope(null, "platform-user");
  const workspace = dashboardThemeScope("restaurant-a", "platform-user");
  assert.deepEqual(workspace, { kind: "restaurant", id: "restaurant-a" });
  const preferences = new Map();
  preferences.set(dashboardThemeKeys(platform).selection, "midnight");
  preferences.set(dashboardThemeKeys(workspace).selection, "royal-gold");
  assert.equal(preferences.get(dashboardThemeKeys(dashboardThemeScope(null, "platform-user")).selection), "midnight");
  assert.equal(preferences.get(dashboardThemeKeys(workspace).selection), "royal-gold");
  assert.notEqual(dashboardThemeKeys(workspace).selection, dashboardThemeKeys(dashboardThemeScope("restaurant-b", null)).selection);
  assert.equal(dashboardThemeScope(null, null), null);
});
