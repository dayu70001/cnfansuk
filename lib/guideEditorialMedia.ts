import type { MeasurementDiagramKind } from "@/components/MeasurementDiagrams";

export type GuideEditorialVisualConfig = {
  showLeadPhotos: boolean;
  leadCaption: string;
  diagram?: MeasurementDiagramKind;
};

/**
 * Curated editorial visual configuration for first-batch illustrated guides.
 * Guides without compliant visual material (such as QC Photos, which must not
 * mislabel regular catalog images as customer order QC photos) remain cleanly
 * text-led until real authorized photography is supplied.
 */
export const GUIDE_EDITORIAL_VISUALS: Readonly<Record<string, GuideEditorialVisualConfig>> = {
  "/cnfans-hoodie-sizing": {
    showLeadPhotos: true,
    leadCaption:
      "Selected hoodie silhouettes from our live Tops catalogue — use shoulder seam placement, sleeve proportion and body ease alongside your flat-lay measurements.",
    diagram: "hoodie",
  },
  "/cnfans-puffer-jacket-sizing": {
    showLeadPhotos: true,
    leadCaption:
      "Selected padded and down puffer silhouettes from our Outerwear catalogue — compare baffle loft, shoulder line and hem length before sizing for winter layers.",
    diagram: "puffer",
  },
  "/cnfans-jeans-sizing": {
    showLeadPhotos: true,
    leadCaption:
      "Selected denim cuts from our Bottoms catalogue — compare thigh ease, leg taper and hem width alongside a pair of jeans you already wear.",
    diagram: "jeans",
  },
  "/cnfans-size-up-or-true-to-size": {
    showLeadPhotos: true,
    leadCaption:
      "Selected styles from our Tops catalogue — label letters vary by cut, so compare flat chest, shoulder and length measurements before sizing up.",
    diagram: "hoodie",
  },
  "/cnfans-hoodie-fabric-weight": {
    showLeadPhotos: true,
    leadCaption:
      "Selected hoodie silhouettes from our live catalogue for general drape reference — check individual product listings for available garment details.",
  },
};

export function getGuideEditorialVisual(path: string): GuideEditorialVisualConfig | null {
  return GUIDE_EDITORIAL_VISUALS[path] || null;
}
