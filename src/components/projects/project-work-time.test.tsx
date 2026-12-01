import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import messages from "../../../messages/uk.json";
import { ProjectWorkTimeSummary } from "./project-work-time";

it("shows the two durations in a stage header and adds the total in the project overview", () => {
  const render = (reviewMinutes: number, showTotal: boolean) => renderToStaticMarkup(
    <NextIntlClientProvider locale="uk" timeZone="Europe/Kyiv" messages={{ ProjectWorkspace: messages.ProjectWorkspace }}>
      <ProjectWorkTimeSummary minutes={{ taskMinutes: 85, reviewMinutes }} ownTimeOnly={showTotal} showTotal={showTotal} />
    </NextIntlClientProvider>,
  );

  const stage = render(0, false);
  expect(stage).toContain("Робота");
  expect(stage).toContain("Перевірка");
  expect(stage).toContain("0 хв");
  expect(stage.match(/1 год 25 хв/g)).toHaveLength(1);

  const overview = render(20, true);
  expect(overview).toContain("Моя робота");
  expect(overview).toContain("Мої перевірки");
  expect(overview).toContain("1 год 45 хв");
});
