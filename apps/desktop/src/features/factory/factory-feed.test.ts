import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { factoryApi } from "./factory-client";
import { useFactoryRead } from "./factory-feed";

afterEach(() => vi.restoreAllMocks());

it.each([
  ["当前令牌没有此操作的权限。（HTTP 403）", false],
  [new Error("资源不存在。（HTTP 404）"), false],
  [new Error("令牌已失效。（HTTP 401）"), false],
  [new Error("网络连接中断"), true],
] as const)(
  "refresh after %s only retains project data on transient failures",
  async (error, retain) => {
    const previous = { id: "t1", name: "协作事务" };
    vi.spyOn(factoryApi, "get")
      .mockResolvedValueOnce(previous)
      .mockRejectedValueOnce(error);
    const { result, rerender } = renderHook(
      (n) => useFactoryRead("/v1/transactions/t1", n),
      { initialProps: 1 },
    );
    await waitFor(() => expect(result.current.data).toEqual(previous));
    rerender(2);
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.data).toEqual(retain ? previous : null);
  },
);
