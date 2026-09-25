import { prisma } from "@/server/db";
import { deleteCategoryAction, saveCategoryAction } from "@/app/actions/admin";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { PageHeader } from "@/components/shared/page";
import { SubmitButton } from "@/components/shared/form-controls";
import { ActionButton, ActionForm } from "@/components/admin/action-controls";

export const metadata = { title: "Categories" };

function CategoryFields({
  c,
}: {
  c?: {
    id: string;
    name: string;
    slug: string;
    icon: string | null;
    platform: string | null;
    sortOrder: number;
    isActive: boolean;
  };
}) {
  return (
    <div className="grid items-end gap-2 sm:grid-cols-6">
      {c && <input type="hidden" name="id" value={c.id} />}
      <Input
        name="name"
        placeholder="Name"
        defaultValue={c?.name}
        required
        className="sm:col-span-2"
      />
      <Input name="slug" placeholder="slug" defaultValue={c?.slug} required />
      <Input name="icon" placeholder="icon" defaultValue={c?.icon ?? ""} />
      <Input
        name="sortOrder"
        type="number"
        defaultValue={c?.sortOrder ?? 0}
        aria-label="Sort order"
      />
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" name="isActive" defaultChecked={c?.isActive ?? true} /> Active
        </label>
        <SubmitButton size="sm">{c ? "Save" : "Add"}</SubmitButton>
      </div>
    </div>
  );
}

export default async function CategoriesPage() {
  const categories = await prisma.category.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: { _count: { select: { services: true } } },
  });
  return (
    <>
      <PageHeader
        title="Categories"
        description="Group services in the catalog. Lower sort order shows first."
      />
      <Card className="mb-6">
        <CardHeader>
          <CardTitle>New category</CardTitle>
        </CardHeader>
        <CardContent>
          <ActionForm action={saveCategoryAction} resetOnSuccess>
            <Label className="sr-only">New category</Label>
            <CategoryFields />
          </ActionForm>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-4 pt-5">
          {categories.map((c) => (
            <div key={c.id} className="rounded-md border p-3">
              <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
                <span>{c._count.services} services</span>
                {c._count.services === 0 && (
                  <ActionButton
                    size="sm"
                    variant="ghost"
                    action={deleteCategoryAction.bind(null, c.id)}
                    confirm="Delete category?"
                  >
                    Delete
                  </ActionButton>
                )}
              </div>
              <ActionForm action={saveCategoryAction}>
                <CategoryFields c={c} />
              </ActionForm>
            </div>
          ))}
        </CardContent>
      </Card>
    </>
  );
}
