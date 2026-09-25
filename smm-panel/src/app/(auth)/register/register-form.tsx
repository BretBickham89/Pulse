"use client";

import { useEffect, useRef } from "react";
import { useFormState } from "react-dom";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { Input, Label } from "@/components/ui/input";
import { FieldError, FormFeedback, SubmitButton } from "@/components/shared/form-controls";
import { registerAction } from "@/app/actions/auth";

export function RegisterForm() {
  const [state, action] = useFormState(registerAction, null);
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!state?.ok || !formRef.current) return;
    const form = new FormData(formRef.current);
    void signIn("credentials", {
      email: form.get("email"),
      password: form.get("password"),
      redirect: false,
    }).then(() => {
      router.push("/dashboard");
      router.refresh();
    });
  }, [state, router]);

  return (
    <form ref={formRef} action={action} className="space-y-4">
      <FormFeedback state={state && !state.ok ? state : null} />
      <div className="space-y-2">
        <Label htmlFor="name">Name (optional)</Label>
        <Input id="name" name="name" autoComplete="name" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required />
        <FieldError state={state} name="email" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
        />
        <FieldError state={state} name="password" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="confirm">Confirm password</Label>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
        <FieldError state={state} name="confirm" />
      </div>
      <label className="flex items-start gap-2 text-sm text-muted-foreground">
        <input type="checkbox" name="terms" className="mt-0.5" required />I agree to the Terms of
        Service and will only order promotion for accounts I own or manage.
      </label>
      <SubmitButton className="w-full" pendingText="Creating account…">
        Create account
      </SubmitButton>
    </form>
  );
}
