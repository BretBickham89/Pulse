import { getCatalog } from "@/server/catalog/catalog";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page";
import { ServicesBrowser } from "./services-browser";

export const metadata = { title: "Services" };

export default async function ServicesPage() {
  const catalog = await getCatalog();
  return (
    <>
      <PageHeader
        title="Services"
        description="Prices are per 1,000 units. Use the calculator to estimate your order."
      />
      <Card>
        <CardContent className="pt-5">
          <ServicesBrowser categories={catalog.categories} services={catalog.services} />
        </CardContent>
      </Card>
    </>
  );
}
