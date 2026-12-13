"use server";

import { auth } from "@/lib/auth/auth";
import { PageInfo } from "@/lib/PageInfo";
import { prisma } from "@/lib/prisma";

type AddPageFormResponse = {
  state: "idle" | "success" | "error";
  timestamp: number;
};

export async function requestAddPage(
  _prevState: AddPageFormResponse,
  formData: FormData
): Promise<AddPageFormResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return { state: "error", timestamp: Date.now() };
  }

  const url = formData.get("url");
  if (typeof url !== "string") {
    return { state: "error", timestamp: Date.now() };
  }

  let pageInfo: Awaited<ReturnType<typeof PageInfo.fetch>>;
  try {
    pageInfo = await PageInfo.fetch(url);
  } catch (e) {
    console.error(`Failed to fetch page info: ${url}`, e);
    return { state: "error", timestamp: Date.now() };
  }

  await prisma.page.upsert({
    where: {
      userId_url: {
        userId: session.user.id,
        url: pageInfo.url,
      },
    },
    create: {
      userId: session.user.id,
      url: pageInfo.url,
      title: pageInfo.title ?? "",
      description: pageInfo.description ?? "",
      image: pageInfo.image,
      favicon: pageInfo.favicon,
    },
    update: {
      title: pageInfo.title ?? "",
      description: pageInfo.description ?? "",
      image: pageInfo.image,
      favicon: pageInfo.favicon,
      createdAt: new Date().toISOString(),
      readAt: null,
    },
  });

  return { state: "success", timestamp: Date.now() };
}
