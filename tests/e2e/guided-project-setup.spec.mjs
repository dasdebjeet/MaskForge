import { test, expect } from "@playwright/test";

async function createTestPng(page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const context = canvas.getContext("2d");
    context.fillStyle = "#24282e";
    context.fillRect(0, 0, 320, 240);
    context.fillStyle = "#ff7048";
    context.fillRect(48, 36, 224, 168);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  return Buffer.from(base64, "base64");
}

test("new projects can move through the guided setup and resume after annotation", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /New project/ }).first().click();
  await page.locator("#project-name").fill("Guided setup test");
  await page.getByRole("button", { name: /Create project/ }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const instanceTask = dialog.getByRole("button", { name: /Instance segmentation/ });
  const semanticTask = dialog.getByRole("button", { name: /Semantic segmentation/ });
  await expect(instanceTask).toHaveAttribute("aria-pressed", "true");
  await semanticTask.click();
  await expect(semanticTask).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "Next" }).click();

  await expect(dialog.getByText("Bring in your images.")).toBeVisible();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "guided-image.png",
    mimeType: "image/png",
    buffer: await createTestPng(page),
  });
  await expect(dialog.locator(".guided-stat-row strong").first()).toHaveText("1");
  await dialog.getByRole("button", { name: "Next" }).click();

  await expect(dialog.getByText("Prepare a dataset.")).toBeVisible();
  const imageCheckboxes = dialog.locator(".guided-image-option input");
  await dialog.getByRole("button", { name: "Select all" }).click();
  await expect(imageCheckboxes).toHaveCount(1);
  await expect(imageCheckboxes.first()).toBeChecked();
  await dialog.getByRole("button", { name: "Clear selection" }).click();
  await expect(imageCheckboxes.first()).not.toBeChecked();
  await dialog.getByRole("button", { name: "Select all" }).click();
  await dialog.getByRole("button", { name: "Create dataset" }).click();

  await expect(dialog.getByText("Create your annotations.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Open Annotation Studio/ })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: /guided-image.png.*Annotate/ })).toBeVisible();
  await dialog.getByRole("button", { name: /guided-image.png.*Annotate/ }).click();
  await expect(page.locator(".studio-vector-layer")).toBeVisible();
  await page.getByRole("button", { name: "Back to dataset" }).click();

  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").getByText("Create your annotations.")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: /Open Annotation Studio/ }).click();
  await expect(page.locator(".studio-vector-layer")).toBeVisible();
  await page.getByRole("button", { name: "Back to dataset" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("dialog").getByText("Validate and export.")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Open validation & export" }).click();
  await expect(page.locator(".dataset-workspace")).toBeVisible();
});

test("creating a project from the Projects page also starts guided setup", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Projects" }).click();
  await page.getByRole("button", { name: "New project" }).click();
  await page.locator("#pm-name").fill("Projects page guided setup");
  await page.locator(".pm-modal").getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").getByText("Define your task.")).toBeVisible();
});
