import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { Settings } from "@earendil-works/pi-roam/v1/web";
import { assertNoPageErrors } from "@igouss/pi-roam-kit/testing/page";
import { within } from "@testing-library/dom";
import { SecretStoreThing } from "../contract.ts";

it("renders SecretStore settings for the owner, saves/rotates/deletes managed secrets, and hides plaintext values", async () => {
  const page = await componentPage({ as: "owner" });
  const storeId = await page.make(SecretStoreThing, {
    name: "Secret Store",
    input: {},
  });
  page.render(<Settings target={{ kind: "thing", workspace: page.team, thing: storeId }} />);

  await page.screen.findByText("System Secrets (Read-Only) (0)");
  await page.screen.findByText("No external system secrets are currently mounted.");
  await page.screen.findByText("No Pi Roam-managed secrets yet.");

  const keyInput = (await page.screen.findByLabelText("Key")) as HTMLInputElement;
  await page.user.click(keyInput);
  await page.user.type(keyInput, "linear/api-key");

  const valueInput = (await page.screen.findByLabelText("Secret value")) as HTMLInputElement;
  await page.user.click(valueInput);
  await page.user.type(valueInput, "lin_super_secret_001");

  const descInput = (await page.screen.findByLabelText(
    "Description (optional)",
  )) as HTMLInputElement;
  await page.user.click(descInput);
  await page.user.type(descInput, "Linear integration");

  const saveBtn = await page.screen.findByRole("button", { name: "Save secret" });
  await page.user.click(saveBtn);

  await page.screen.findByText("Secret saved to the Pi Roam vault.");
  const rowCell = await page.screen.findByText("pi-roam:linear/api-key");
  const secretRow = rowCell.closest("tr");
  assert.ok(secretRow !== null, "expected secret entry to render inside a table row");
  await page.screen.findByText("Linear integration");
  assert.equal(valueInput.value, "", "secret value input must clear after save");
  assert.equal(
    (document.body.textContent ?? "").includes("lin_super_secret_001"),
    false,
    "plaintext secret value must never be rendered in DOM",
  );

  const rotateBtn = within(secretRow).getByRole("button", { name: "Rotate" });
  await page.user.click(rotateBtn);
  assert.equal(keyInput.value, "linear/api-key");
  assert.equal(descInput.value, "Linear integration");

  const deleteBtn = within(secretRow).getByRole("button", { name: "Delete" });
  await page.user.click(deleteBtn);
  await page.screen.findByText("Secret deleted.");
  await page.screen.findByText("No Pi Roam-managed secrets yet.");

  const refreshBtn = await page.screen.findByRole("button", { name: "Reload system secrets" });
  await page.user.click(refreshBtn);
  await page.screen.findByText("Reloaded system secrets.");
  assertNoPageErrors(page);
});

it("shows read-only metadata tables and hides write controls for a non-owner Admin", async () => {
  const page = await componentPage({ as: "admin" });
  const storeId = await page.make(SecretStoreThing, {
    name: "Secret Store",
    input: {},
  });
  page.render(<Settings target={{ kind: "thing", workspace: page.team, thing: storeId }} />);

  await page.screen.findByText("System Secrets (Read-Only) (0)");
  await page.screen.findByText("Pi Roam Secrets (Managed)");
  assert.equal(
    page.screen.queryByRole("button", { name: "Save secret" }),
    null,
    "non-owner Admin must not see Save secret button",
  );
  assert.equal(
    page.screen.queryByRole("button", { name: "Reload system secrets" }),
    null,
    "non-owner Admin must not see Reload system secrets button",
  );
  assert.equal(
    page.screen.queryByText("Add or Rotate Pi Roam Secret"),
    null,
    "non-owner Admin must not see Add or Rotate form",
  );
  assertNoPageErrors(page);
});
