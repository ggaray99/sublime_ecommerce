import type { Metadata } from "next";
import { InfoPage } from "@/components/info-page";
import { infoPages } from "@/data/site";
import { businessRows } from "@/server/settings/business";
import { getBusinessData, getInfoPage } from "@/server/settings/session";

const content = infoPages.politicas;

export const metadata: Metadata = {
  title: content.title,
  description: content.description,
  alternates: { canonical: "/politicas" },
};

export default async function PoliticasPage() {
  const [page, business] = await Promise.all([getInfoPage("politicas"), getBusinessData()]);
  const rows = businessRows(business);
  // The loaded business data closes the page; nothing shows while it is empty.
  const sections = rows.length ? [...page.sections, { title: "Datos del vendedor", body: rows.map(([label, value]) => `${label}: ${value}`).join("\n\n") }] : page.sections;
  return <InfoPage content={{ ...page, sections }} />;
}
