import { requireUser } from "@/server/auth/session";
import { getCatalog } from "@/server/catalog/catalog";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page";
import { OrderForm } from "@/components/orders/order-form";

export const metadata = { title: "New order" };

export default async function NewOrderPage({
  searchParams,
}: {
  searchParams: Record<string, string | undefined>;
}) {
  const [user, catalog] = await Promise.all([requireUser(), getCatalog()]);
  const quantity = Number(searchParams.quantity);
  return (
    <>
      <PageHeader
        title="New order"
        description="Pick a service, paste your link and choose a quantity."
      />
      <Card className="max-w-3xl">
        <CardContent className="pt-5">
          <OrderForm
            categories={catalog.categories}
            services={catalog.services}
            balance={user.balance.toString()}
            initial={{
              serviceId: searchParams.service,
              link: searchParams.link,
              quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : undefined,
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
