import { afterEach, describe, expect, it, vi } from "vitest";
import type { IUser } from "@/core/types";

// В authSlice список администраторов формируется один раз при загрузке модуля.
// Поэтому каждый тест сначала очищает кеш модулей, задаёт переменную окружения
// и только затем динамически импортирует редьюсер.
async function loadAuthSlice() {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_ADMIN_EMAILS", "admin@example.com,");
  return import("./authSlice");
}

afterEach(() => {
  // Не даём переменной окружения и кешу модулей влиять на следующие тесты.
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("срез авторизации", () => {
  it("начинает работу в состоянии загрузки без пользователя", async () => {
    const { default: reducer } = await loadAuthSlice();

    // Вызов редьюсера без начального состояния должен вернуть initialState.
    // Неизвестное действие не должно менять это состояние.
    expect(reducer(undefined, { type: "init" })).toEqual({
      user: null,
      loading: true,
      isFallback: false,
      error: null,
    });
  });

  it("определяет администратора без учёта регистра и сбрасывает ошибку", async () => {
    const { default: reducer, setError, setUser } = await loadAuthSlice();
    // В окружении задан адрес в нижнем регистре, а у пользователя — в верхнем.
    const user: IUser = {
      uid: "user-1",
      email: "ADMIN@example.com",
      isAnonymous: false,
    };

    // Сначала создаём состояние с ошибкой, затем устанавливаем пользователя.
    // Проверяем, что сравнение email нечувствительно к регистру,
    // а успешная установка пользователя очищает предыдущую ошибку.
    const stateWithError = reducer(undefined, setError("Предыдущая ошибка"));
    const state = reducer(stateWithError, setUser(user));

    expect(state.user).toEqual({ ...user, isAdmin: true });
    expect(state.error).toBeNull();
  });

  it("сбрасывает пользователя и резервный режим при выходе", async () => {
    const { default: reducer, logoutUser, setFallbackMode } =
      await loadAuthSlice();
    // Переводим авторизацию в резервный режим, имитируя локальный профиль.
    const fallbackState = reducer(undefined, setFallbackMode("guest-1"));

    expect(fallbackState.isFallback).toBe(true);

    // Выход должен удалить пользователя, отключить резервный режим,
    // завершить загрузку и очистить сообщение об ошибке.
    expect(reducer(fallbackState, logoutUser())).toEqual({
      user: null,
      loading: false,
      isFallback: false,
      error: null,
    });
  });
});
