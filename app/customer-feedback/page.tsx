import type { Metadata } from "next";
import { CustomerFeedbackGalleryClient } from "@/components/CustomerFeedbackGalleryClient";
import { customerFeedbackItems } from "@/data/customerFeedback";
import { SITE_NAME } from "@/lib/site";

export const metadata: Metadata = {
  title: { absolute: `Customer Feedback | ${SITE_NAME}` },
  description: "Real customer messages, delivery updates and product feedback from CNFans UK customers.",
  robots: { index: false, follow: true },
};

export default function CustomerFeedbackPage() {
  return <CustomerFeedbackGalleryClient items={customerFeedbackItems} />;
}
