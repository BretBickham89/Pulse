import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page";
import { ProviderForm } from "@/components/admin/provider-form";

export const metadata = { title: "Add provider" };

export default function NewProviderPage() {
  return (
    <>
      <PageHeader
        title="Add provider"
        description="API keys are encrypted at rest (AES-256-GCM) and never shown again."
      />
      <Card className="max-w-3xl">
        <CardContent className="pt-5">
          <ProviderForm />
        </CardContent>
      </Card>
    </>
  );
}
