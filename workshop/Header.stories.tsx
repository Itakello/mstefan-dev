import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useEffect, useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { Header } from "@/components/Header";
import { LanguageSelector } from "@/components/LanguageSelector";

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
    const open = within(canvasElement).queryByRole("button", { name: "Open navigation" });
    if (open) await userEvent.click(open);
    await expect(within(canvasElement).getByRole("button", { name: "Toggle theme" })).toBeVisible();
    await expect(within(canvasElement).getByRole("button", { name: "Italiano" })).toBeVisible();
    await expect(within(canvasElement).queryByRole("button", { name: "English" })).not.toBeInTheDocument();
  },
};


export const LanguageKeyboardFocus: Story = {
  render: () => <div className="w-44 p-2"><LanguageSelector locale="en" /></div>,
  parameters: { chromatic: { forcedColors: "active" } },
  play: async (context) => {
    const language = await within(context.canvasElement).findByRole("button", { name: "Italiano" });
    await userEvent.tab();
    await expect(language).toHaveFocus();
    await expect(language.matches(":focus-visible")).toBe(true);
    await waitFor(() => {
      expect(getComputedStyle(language).outlineStyle).toBe("solid");
      expect(getComputedStyle(language).outlineWidth).toBe("2px");
      expect(getComputedStyle(language).outlineOffset).toBe("2px");
    });
  },
};
