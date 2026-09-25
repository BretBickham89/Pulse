import { prisma } from "@/server/db";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page";
import { ServiceForm } from "@/components/admin/service-form";

export const metadata = { title: "New service" };

export default async function NewServicePage() {
  const categories = await prisma.category.findMany({ orderBy: { sortOrder: "asc" } });
  return (
    <>
      <PageHeader
        title="New service"
        description="After saving, add at least one provider mapping to make it orderable."
      />
      <Card className="max-w-3xl">
        <CardContent className="pt-5">
          {categories.length ? (
            <ServiceForm categories={categories} />
          ) : (
            <p className="text-sm">Create a category first.</p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
