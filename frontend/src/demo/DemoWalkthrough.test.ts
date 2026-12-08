import { describe, expect, it } from "vitest";

import { demoWalkthroughSteps } from "./DemoWalkthrough";

describe("demo walkthrough", () => {
  it("keeps the semantic incident story ordered and compact", () => {
    expect(demoWalkthroughSteps).toHaveLength(4);
    expect(demoWalkthroughSteps.map((step) => step.title)).toEqual([
      "Bekijk de infrastructuur",
      "Volg de datalaag",
      "Volg de impact",
      "Bekijk de hoofdoorzaak",
    ]);
  });
});
