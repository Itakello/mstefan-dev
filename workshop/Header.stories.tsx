import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useEffect, useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { Header } from "@/components/Header";

function HeaderPreview() {
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  return <div className="min-h-80 max-sm:min-h-96">{ready && <Header locale="en" />}</div>;
}

const meta = {
  title: "Workshop/Header", component: Header,
  args: { locale: "en" },
  parameters: { nextjs: { navigation: { pathname: "/en" } } },
} satisfies Meta<typeof Header>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Navigation: Story = {
  render: () => <HeaderPreview />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole("banner");
    await Promise.all([...canvasElement.querySelectorAll("img")].map((image) => image.decode()));
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "Open navigation" }));
    await expect(within(canvasElement).getByRole("button", { name: "Italiano" })).toBeVisible();
    await expect(within(canvasElement).queryByRole("button", { name: "English" })).not.toBeInTheDocument();
  },
};


export const LanguageKeyboardFocus: Story = {
  ...Navigation,
  parameters: { chromatic: { forcedColors: "active" } },
  play: async (context) => {
    await within(context.canvasElement).findByRole("banner");
    await Promise.all([...context.canvasElement.querySelectorAll("img")].map((image) => image.decode()));
    const menu = within(context.canvasElement).getByRole("button", { name: "Open navigation" });
    for (let count = 0; count < 10 && menu !== document.activeElement; count += 1) await userEvent.tab();
    await expect(menu).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    const language = within(context.canvasElement).getByRole("button", { name: "Italiano" });
    for (let count = 0; count < 10 && language !== document.activeElement; count += 1) await userEvent.tab();
    await expect(language).toHaveFocus();
    await expect(language.matches(":focus-visible")).toBe(true);
    await waitFor(() => expect(getComputedStyle(language).outlineStyle).not.toBe("none"));
  },
};
