import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PageHeader, Pagination } from "@/components/shared/page";
import { formatDate, formatUsd } from "@/lib/format";

export const metadata = { title: "Users" };
const PAGE_SIZE = 30;

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Record<string, string | undefined>;
}) {
  const page = Math.max(1, Number(searchParams.page) || 1);
  const where: Prisma.UserWhereInput = searchParams.q
    ? {
        OR: [
          { email: { contains: searchParams.q, mode: "insensitive" } },
          { name: { contains: searchParams.q, mode: "insensitive" } },
        ],
      }
    : {};
  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { _count: { select: { orders: true } } },
    }),
    prisma.user.count({ where }),
  ]);

  return (
    <>
      <PageHeader title="Users" description={`${total.toLocaleString()} accounts`} />
      <Card>
        <CardContent className="pt-5">
          <form className="mb-4 flex max-w-md gap-2">
            <Input name="q" placeholder="Search email or name" defaultValue={searchParams.q} />
            <Button variant="secondary" type="submit">
              Search
            </Button>
          </form>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead className="text-right">Balance</TableHead>
                <TableHead className="text-right">Spent</TableHead>
                <TableHead className="text-right">Orders</TableHead>
                <TableHead>Joined</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.id}>
                  <TableCell>
                    <Link
                      href={`/admin/users/${u.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {u.email}
                    </Link>
                    {u.role === "ADMIN" && <Badge className="ml-2">admin</Badge>}
                    {u.isBanned && (
                      <Badge variant="destructive" className="ml-2">
                        banned
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatUsd(u.balance.toString())}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatUsd(u.totalSpent.toString())}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{u._count.orders}</TableCell>
                  <TableCell className="text-muted-foreground">{formatDate(u.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pagination
            page={page}
            pages={Math.ceil(total / PAGE_SIZE)}
            basePath="/admin/users"
            params={searchParams}
          />
        </CardContent>
      </Card>
    </>
  );
}
