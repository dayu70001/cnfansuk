import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("temporary Black Friday entry points, branches and styles are removed", () => {
  const homepage = read("app/page.tsx");
  const cart = read("components/CartDrawer.tsx");
  const checkout = read("components/CheckoutFlow.tsx");
  const styles = read("app/globals.css");

  assert.doesNotMatch(homepage, /BlackFridayCampaign|isBlackFridayActiveAt/);
  assert.doesNotMatch(cart, /BlackFridayCartNotice/);
  assert.doesNotMatch(checkout, /BlackFriday|blackFriday|bf-/i);
  assert.doesNotMatch(styles, /Black Friday Week:|\.bf-/i);

  for (const file of [
    "components/BlackFridayCampaign.tsx",
    "components/BlackFridayCartNotice.tsx",
    "components/BlackFridayOrderOffer.tsx",
    "components/useBlackFridayActive.ts",
    "lib/blackFriday.ts",
  ]) {
    assert.equal(fs.existsSync(path.join(root, file)), false, `${file} is activity-only`);
  }
});

test("order success keeps data-driven payment status and the normal support links", () => {
  const confirmation = read("components/OrderConfirmationDetails.tsx");

  assert.match(confirmation, /order\.paymentStage[\s\S]*?orderPaymentStageLabel\(order\.paymentStage/);
  assert.match(confirmation, /orderPaymentStageLabel\(getOrderPaymentStage\(\{ status: order\.status \}\), "en"\)/);
  assert.match(confirmation, /Confirm order on WhatsApp/);
  assert.match(confirmation, /href="\/track-order"/);
  assert.doesNotMatch(confirmation, /Black Friday|blackFriday|bf-|Payment submitted/i);
});
