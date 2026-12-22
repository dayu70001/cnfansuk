import type { Metadata } from "next";
import { GlobalFindsGuidePage } from "@/components/GlobalFindsGuidePage";
import { getPhaseSixGuide } from "@/lib/phaseSixGuides";
import { buildGuideMetadata } from "@/lib/seoPage";

const guide = getPhaseSixGuide("/cnfans-windbreaker-finds");
export const revalidate = 3600;

export const metadata: Metadata = buildGuideMetadata({ path: guide.path, title: guide.title, description: guide.description });
export default function CnfansWindbreakerFindsPage() { return <GlobalFindsGuidePage guide={guide} />; }
