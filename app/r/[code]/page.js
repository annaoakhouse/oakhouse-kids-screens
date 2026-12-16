import Remote from "./Remote";

export const dynamic = "force-dynamic";

export const metadata = { title: "Oakhouse Kids Screens · Remote" };

export default async function RemotePage({ params, searchParams }) {
  const { code } = await params;
  const { k } = await searchParams;
  return <Remote code={String(code).toUpperCase()} token={String(k || "")} />;
}
