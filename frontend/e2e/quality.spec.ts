import { test, expect } from "@playwright/test";

test("inventory stays usable without events, respects motion and fits a phone", async ({ page, request }) => {
  await request.post("/api/v1/demo/exit");
  const fixture = await request.post("/api/v1/services", { data: {
    name: "Mobile-" + Date.now(), kind: "tcp", host: "127.0.0.1", port: 9, maintenance_enabled: true,
  } });
  expect(fixture.ok()).toBeTruthy();
  const {id, name} = await fixture.json();
  try {
    await page.setViewportSize({width:390,height:844});
    const workers: string[] = [];
    page.on("request", r => { if (r.url().includes("elk-worker")) workers.push(r.url()); });
    await page.route("**/api/v1/events?limit=30", route => route.fulfill({status:503,json:{detail:"Offline"}}));
    await page.goto("/#/services");
    const search = page.getByRole("textbox",{name:"Zoeken",exact:true});
    await search.fill(" "+name+" ");
    const row = page.locator(".service-table-row");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Onderhoud");
    await expect(page.getByText("Alle services gezond")).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
    expect(workers).toEqual([]);
    await page.emulateMedia({reducedMotion:"reduce"});
    await expect(page.locator(".shell")).toHaveClass(/motion-off/);
    await page.goto("/#/overview");
    await expect(page.locator(".partial-warning")).toContainText("Activiteit");
    await expect(page.locator(".overview-lead")).toBeVisible();
    await page.unrouteAll();
    await page.getByRole("button",{name:"Opnieuw proberen"}).first().click();
    await expect(page.locator(".partial-warning")).toHaveCount(0);
  } finally { await request.delete("/api/v1/services/"+id); }
});

test("configuration preview validates dependencies without writing", async ({request})=>{
  const before=await (await request.get("/api/v1/services")).json();
  const data={content:"version: 1\nservices: []\n", format:"yaml",mode:"replace"};
  const response=await request.post("/api/v1/config/preview",{data});
  expect(response.ok()).toBeTruthy();
  expect((await response.json()).deleted.length).toBeGreaterThanOrEqual(before.length);
  expect((await (await request.get("/api/v1/services")).json()).length).toBe(before.length);
  expect((await request.post("/api/v1/config/preview",{data:{...data,content:"not: [valid"}})).status()).toBe(422);
});
