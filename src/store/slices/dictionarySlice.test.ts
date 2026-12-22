import { configureStore } from "@reduxjs/toolkit";
import type { IWord } from "@/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Минимальные контракты объектов Firestore, которые реально использует dictionarySlice.
// Описываем их явно вместо `any`, чтобы TypeScript проверял структуру тестовых данных.
interface FirestoreDocMock {
  id: string;
  data: () => Record<string, unknown>;
}

interface FirestoreSnapshotMock {
  forEach: (callback: (document: FirestoreDocMock) => void) => void;
}

// vi.hoisted выполняется Vitest до поднятия vi.mock и импортов модулей.
// Благодаря этому мы получаем ссылки на те же мок-функции, которые затем
// подставляются в firebase/firestore и проверяются в expect(...).
const firestoreMocks = vi.hoisted(() => ({
  addDoc: vi.fn<(...args: unknown[]) => Promise<{ id: string }>>(),
  collection: vi.fn<(...args: unknown[]) => unknown>(),
  doc: vi.fn<(...args: unknown[]) => unknown>(),
  getDocs: vi.fn<(...args: unknown[]) => Promise<FirestoreSnapshotMock>>(),
  query: vi.fn<(...args: unknown[]) => unknown>(),
  updateDoc: vi.fn<(...args: unknown[]) => Promise<void>>(),
  where: vi.fn<(...args: unknown[]) => unknown>(),
}));

// Мок сервиса ИИ для генерации иллюстраций к словам.
// Позволяет точно задавать base64-строку, null (ошибка генерации) или порядок вызовов.
const aiServiceMock = vi.hoisted(() => ({
  getImageForWord: vi.fn<
    (visualPrompt: string | undefined, english: string) => Promise<string | null>
  >(),
}));

// Мок хранилища Supabase для загрузки сгенерированных картинок по base64 и имени файла.
const supabaseMocks = vi.hoisted(() => ({
  uploadWordImage: vi.fn<
    (base64Image: string, fileName: string) => Promise<string | null>
  >(),
}));

// Мок action creator'а уведомлений из uiSlice.
// Возвращает простое синхронное действие без реального setTimeout, чтобы тесты
// не зависели от таймеров и быстро проверяли текст и тип уведомления.
const notificationMock = vi.hoisted(() => ({
  showNotificationWithTimeout: vi.fn(
    (payload: {
      text: string;
      type: "success" | "error" | "warning" | "info";
    }) => ({
      type: "ui/testNotification" as const,
      payload,
    }),
  ),
}));

// Подменяем модуль инициализации Firebase пустым объектом `db`, чтобы импорт
// dictionarySlice не требовал реальных ключей и сетевого подключения.
vi.mock("@/core/firebase", () => ({ db: {} }));

// Подменяем сервисы генерации картинок, загрузки файлов, SDK Firestore и uiSlice.
vi.mock("@/core/services/aiService", () => ({
  aiService: aiServiceMock,
}));
vi.mock("@/core/supabase", () => supabaseMocks);
vi.mock("firebase/firestore", () => firestoreMocks);
vi.mock("./uiSlice", () => notificationMock);

// Импортируем редьюсеры и thunk'и уже после объявления vi.mock,
// чтобы внутри них гарантированно использовались замоканные зависимости.
import authReducer, { setUser } from "./authSlice";
import dictionaryReducer, {
  addProfile,
  fetchWordsThunk,
  finishTrainingWordsThunk,
  saveWordThunk,
  toggleWordStatusThunk,
} from "./dictionarySlice";
import trainingReducer from "./trainingSlice";

interface TestUIState {
  activeTab: "learn" | "add" | "dictionary" | "profiles";
  notification: null;
}

// Заглушка UI-редьюсера: thunk'ам из dictionarySlice нужна корректная форма
// корневого стейта (RootState), но сам UI-стейт в этих тестах не меняется.
function testUIReducer(
  state: TestUIState = { activeTab: "learn", notification: null },
): TestUIState {
  return state;
}

// Фабрика тестовых слов с предсказуемыми значениями по умолчанию и поддержкой
// точечного переопределения любых полей через `overrides`.
function makeWord(id: string, overrides: Partial<IWord> = {}): IWord {
  const progress = overrides.progress ?? 0;

  return {
    id,
    english: `word-${id}`,
    russian: `слово-${id}`,
    context: `Пример ${id}`,
    progress,
    // По доменным правилам слово со 100% прогресса помечается как изученное (`learned`),
    // если статус не задан явно через overrides.
    status: overrides.status ?? (progress >= 100 ? "learned" : "learning"),
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

interface CreateTestStoreOptions {
  userId?: string | null;
  email?: string;
  words?: IWord[];
}

// Собирает изолированный Redux store для каждого теста, чтобы состояние
// предыдущего сценария никогда не утекало в следующий.
function createTestStore(options: CreateTestStoreOptions = {}) {
  const store = configureStore({
    reducer: {
      auth: authReducer,
      dictionary: dictionaryReducer,
      ui: testUIReducer,
      training: trainingReducer,
    },
  });

  // По умолчанию подставляем авторизованного пользователя `"user-1"`.
  // Передача `userId: null` позволяет протестировать ветку неавторизованного доступа.
  const userId = options.userId === undefined ? "user-1" : options.userId;

  if (userId !== null) {
    store.dispatch(
      setUser({
        uid: userId,
        email: options.email ?? "user@example.com",
        isAnonymous: false,
      }),
    );
  }

  // Если тесту нужен уже заполненный словарь, кладём слова через готовое
  // fulfilled-действие без реального асинхронного запроса в Firestore.
  if (options.words) {
    store.dispatch(
      fetchWordsThunk.fulfilled(options.words, "seed-request-id"),
    );
  }

  return store;
}

// Преобразует массив слов в объект, похожий на Firestore QuerySnapshot,
// где данные документа отдаются через `data()`, а идентификатор лежит в `doc.id`.
function makeFirestoreSnapshot(words: IWord[]): FirestoreSnapshotMock {
  const documents: FirestoreDocMock[] = words.map((word) => ({
    id: word.id,
    data: () => ({
      english: word.english,
      russian: word.russian,
      context: word.context,
      imageUrl: word.imageUrl,
      progress: word.progress,
      status: word.status,
      createdAt: word.createdAt,
      visualPrompt: word.visualPrompt,
    }),
  }));

  return {
    forEach(callback) {
      documents.forEach(callback);
    },
  };
}

// "Отложенный" Promise позволяет вручную управлять моментом завершения запроса:
// сначала проверить промежуточное состояние (например, `status === "loading"`),
// а затем вызвать `resolve(...)` и проверить итоговый результат.
function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

// Перед каждым тестом полностью сбрасываем историю вызовов и реализации моков,
// а затем задаём базовые успешные заглушки для типовых операций.
beforeEach(() => {
  vi.resetAllMocks();

  notificationMock.showNotificationWithTimeout.mockImplementation((payload) => ({
    type: "ui/testNotification" as const,
    payload,
  }));

  firestoreMocks.collection.mockReturnValue("mock-words-collection");
  firestoreMocks.where.mockReturnValue("mock-user-filter");
  firestoreMocks.query.mockReturnValue("mock-words-query");
  firestoreMocks.doc.mockReturnValue("mock-word-doc-ref");
  firestoreMocks.updateDoc.mockResolvedValue(undefined);
  supabaseMocks.uploadWordImage.mockResolvedValue(
    "https://images.example/word.png",
  );
});

describe("срез словаря", () => {
  // Группа 1: синхронные редьюсеры. Вызываются напрямую без dispatch thunk'ов
  // и без обращения к внешним сервисам.
  describe("профили и прогресс", () => {
    it("обрезает пробелы в имени нового профиля и очищает его слова", () => {
      // Инициализируем стейт со словом, чтобы убедиться, что создание нового профиля
      // сбрасывает список слов под пустой новый профиль.
      const initialState = dictionaryReducer(
        undefined,
        fetchWordsThunk.fulfilled([makeWord("1")], "request-1"),
      );

      // 1. Создание нового профиля с пробелами по краям.
      const nextState = dictionaryReducer(initialState, addProfile("  Работа  "));

      expect(nextState.profiles).toEqual(["Основной профиль", "Работа"]);
      expect(nextState.currentProfile).toBe("Работа");
      expect(nextState.words).toEqual([]);

      // 2. Повторное добавление того же профиля (с учётом trim) не должно дублировать
      // его и не должно затирать уже добавленные в профиль слова.
      const duplicateState = dictionaryReducer(
        { ...nextState, words: [makeWord("2")] },
        addProfile(" Работа "),
      );
      expect(duplicateState.words).toEqual([makeWord("2")]);

      // 3. Строка только из пробелов после trim пуста и должна игнорироваться.
      const emptyNameState = dictionaryReducer(
        duplicateState,
        addProfile("   "),
      );
      expect(emptyNameState.profiles).toEqual(nextState.profiles);
    });

    it("меняет прогресс шагами по 25, ограничивает его и обновляет статус", () => {
      // Подготавливаем 4 граничных кейса для проверки расчёта прогресса и статуса.
      const words = [
        makeWord("upgrade-to-learned", { progress: 75 }), // 75 + 25 = 100 -> "learned"
        makeWord("downgrade-to-zero", { progress: 0 }), // 0 - 25 -> зажимается до 0
        makeWord("upgrade", { progress: 25 }), // 25 + 25 = 50 -> "learning"
        makeWord("untouched", { progress: 50 }), // нет в results -> не меняется
      ];
      const state = dictionaryReducer(
        undefined,
        fetchWordsThunk.fulfilled(words, "request-1"),
      );
      const results = [
        { wordId: "upgrade-to-learned", action: "upgrade" as const },
        { wordId: "downgrade-to-zero", action: "downgrade" as const },
        { wordId: "upgrade", action: "upgrade" as const },
      ];

      // Передаём готовый fulfilled-результат тренировки напрямую в редьюсер.
      const nextState = dictionaryReducer(
        state,
        finishTrainingWordsThunk.fulfilled(results, "request-2", results),
      );

      expect(nextState.words).toMatchObject([
        { id: "upgrade-to-learned", progress: 100, status: "learned" },
        { id: "downgrade-to-zero", progress: 0, status: "learning" },
        { id: "upgrade", progress: 50, status: "learning" },
        { id: "untouched", progress: 50, status: "learning" },
      ]);
    });
  });

  // Группа 2: загрузка слов из Firestore через fetchWordsThunk.
  describe("загрузка слов (fetchWordsThunk)", () => {
    it("загружает слова текущего пользователя и показывает состояние загрузки", async () => {
      // Кладём слова в снапшоте в обратном порядке (сначала старое, потом новое),
      // чтобы проверить, что thunk сортирует их от новых к старым.
      const newestWord = makeWord("newest", {
        progress: 25,
        createdAt: "2026-02-01T00:00:00.000Z",
      });
      const oldestWord = makeWord("oldest", {
        progress: 0,
        createdAt: "2026-01-01T00:00:00.000Z",
      });
      const firestoreResponse = createDeferred<FirestoreSnapshotMock>();
      firestoreMocks.getDocs.mockReturnValue(firestoreResponse.promise);

      const store = createTestStore({ userId: "user-1" });
      const request = store.dispatch(fetchWordsThunk());

      // Пока Promise от getDocs ещё не разрешён, статус должен быть "loading".
      expect(store.getState().dictionary.status).toBe("loading");

      // Разрешаем запрос и ждём завершения thunk'а.
      firestoreResponse.resolve(makeFirestoreSnapshot([oldestWord, newestWord]));
      const result = await request;

      expect(result.type).toBe(fetchWordsThunk.fulfilled.type);
      expect(firestoreMocks.collection).toHaveBeenCalledWith({}, "words");
      expect(firestoreMocks.where).toHaveBeenCalledWith(
        "userId",
        "==",
        "user-1",
      );
      expect(firestoreMocks.getDocs).toHaveBeenCalledWith("mock-words-query");
      expect(store.getState().dictionary).toMatchObject({
        status: "idle",
        words: [{ id: "newest" }, { id: "oldest" }],
      });
    });

    it("отклоняет загрузку слов, если пользователь не авторизован", async () => {
      // В стейте auth нет пользователя (`userId: null`).
      const store = createTestStore({ userId: null });
      const result = await store.dispatch(fetchWordsThunk());

      // Запрос должен завершиться ошибкой до обращения к Firestore.
      expect(result.type).toBe(fetchWordsThunk.rejected.type);
      expect(result.payload).toBe("Пользователь не авторизован");
      expect(firestoreMocks.getDocs).not.toHaveBeenCalled();
      expect(store.getState().dictionary.status).toBe("failed");
    });

    it("переводит словарь в failed при ошибке Firestore getDocs", async () => {
      // Эмулируем сетевую/серверную ошибку Firestore при чтении коллекции.
      firestoreMocks.getDocs.mockRejectedValueOnce(
        new Error("Firestore unavailable"),
      );
      const store = createTestStore({ userId: "user-1" });

      const result = await store.dispatch(fetchWordsThunk());

      expect(result.type).toBe(fetchWordsThunk.rejected.type);
      expect(store.getState().dictionary.status).toBe("failed");
    });
  });

  // Группа 3: добавление нового слова, опциональная генерация картинки и обработка ошибок.
  describe("сохранение слов (saveWordThunk)", () => {
    it("сохраняет слово без изображения и обрезает пробелы в полях", async () => {
      firestoreMocks.addDoc.mockResolvedValueOnce({ id: "saved-word" });
      const store = createTestStore({ userId: "user-1" });

      // Флаг `needImage` не передан — генерация изображения вызываться не должна.
      const result = await store.dispatch(
        saveWordThunk({
          english: "  apple  ",
          russian: "  яблоко  ",
          context: "  I ate an apple.  ",
        }),
      );

      expect(result.type).toBe(saveWordThunk.fulfilled.type);
      expect(firestoreMocks.addDoc).toHaveBeenCalledWith(
        "mock-words-collection",
        expect.objectContaining({
          userId: "user-1",
          english: "apple",
          russian: "яблоко",
          context: "I ate an apple.",
          imageUrl: "",
          progress: 0,
          status: "learning",
        }),
      );
      expect(aiServiceMock.getImageForWord).not.toHaveBeenCalled();
      expect(store.getState().dictionary.words[0]).toMatchObject({
        id: "saved-word",
        english: "apple",
        russian: "яблоко",
        context: "I ate an apple.",
        imageUrl: "",
        progress: 0,
        status: "learning",
      });
      expect(notificationMock.showNotificationWithTimeout).toHaveBeenCalledWith({
        text: "Слово успешно добавлено!",
        type: "success",
      });
    });

    it("генерирует и сохраняет изображение вместе со словом", async () => {
      // Фиксируем порядок вызовов внешних сервисов: сначала ИИ, затем Supabase.
      const callOrder: string[] = [];

      firestoreMocks.addDoc.mockResolvedValueOnce({ id: "word-with-image" });
      aiServiceMock.getImageForWord.mockImplementationOnce(async () => {
        callOrder.push("ai");
        return "base64-image";
      });
      supabaseMocks.uploadWordImage.mockImplementationOnce(async () => {
        callOrder.push("supabase");
        return "https://images.example/apple.png";
      });

      const store = createTestStore({ userId: "user-1" });

      const result = await store.dispatch(
        saveWordThunk({
          english: "  Red Apple  ",
          russian: "Красное яблоко",
          context: "A red apple.",
          needImage: true,
          visualPrompt: "A red apple on a table",
        }),
      );

      expect(result.type).toBe(saveWordThunk.fulfilled.type);
      expect(callOrder).toEqual(["ai", "supabase"]);
      expect(aiServiceMock.getImageForWord).toHaveBeenCalledWith(
        "A red apple on a table",
        "  Red Apple  ",
      );
      // Имя файла для Supabase нормализуется в нижний регистр с подчёркиванием.
      expect(supabaseMocks.uploadWordImage).toHaveBeenCalledWith(
        "base64-image",
        "red_apple",
      );
      // В Firestore записывается публичный URL картинки из Supabase, а не raw base64.
      expect(firestoreMocks.addDoc).toHaveBeenCalledWith(
        "mock-words-collection",
        expect.objectContaining({
          english: "Red Apple",
          imageUrl: "https://images.example/apple.png",
        }),
      );
      expect(store.getState().dictionary.words[0].imageUrl).toBe(
        "https://images.example/apple.png",
      );
    });

    it("сохраняет слово, даже если генерация изображения не удалась", async () => {
      // Если картинка не сгенерировалась, слово всё равно должно сохраниться в словарь,
      // но с пустым `imageUrl` и предупреждающим уведомлением (`warning`).
      firestoreMocks.addDoc.mockResolvedValueOnce({ id: "word-without-image" });
      aiServiceMock.getImageForWord.mockResolvedValueOnce(null);
      const store = createTestStore({ userId: "user-1" });

      const result = await store.dispatch(
        saveWordThunk({
          english: "tree",
          russian: "дерево",
          context: "A tall tree.",
          needImage: true,
        }),
      );

      expect(result.type).toBe(saveWordThunk.fulfilled.type);
      expect(supabaseMocks.uploadWordImage).not.toHaveBeenCalled();
      expect(firestoreMocks.addDoc).toHaveBeenCalledWith(
        "mock-words-collection",
        expect.objectContaining({ english: "tree", imageUrl: "" }),
      );
      expect(store.getState().dictionary.words[0].id).toBe("word-without-image");
      expect(notificationMock.showNotificationWithTimeout).toHaveBeenCalledWith({
        text: "Слово добавлено, но картинка не сгенерировалась",
        type: "warning",
      });
    });

    it("отклоняет сохранение при ошибке Firestore addDoc и не добавляет слово в стейт", async () => {
      // Сохраняем исходный список слов, чтобы убедиться, что при ошибке записи
      // он остаётся нетронутым и не появляется уведомление об успехе.
      const initialWords = [makeWord("existing", { progress: 25 })];
      firestoreMocks.addDoc.mockRejectedValueOnce(new Error("Permission denied"));
      const store = createTestStore({ userId: "user-1", words: initialWords });

      const result = await store.dispatch(
        saveWordThunk({
          english: "broken",
          russian: "сломанный",
          context: "Broken word.",
        }),
      );

      expect(result.type).toBe(saveWordThunk.rejected.type);
      expect(store.getState().dictionary.words).toEqual(initialWords);
      expect(notificationMock.showNotificationWithTimeout).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "success" }),
      );
    });
  });

  // Группа 4: переключение статуса слова между «в процессе» и «изучено».
  describe("переключение статуса (toggleWordStatusThunk)", () => {
    it("переключает статус слова в обе стороны и сохраняет изменения", async () => {
      const store = createTestStore({
        words: [makeWord("toggle-me", { progress: 50 })],
      });

      // Первый вызов переводит слово из обучения в изученное (progress -> 100, status -> "learned").
      const learnedResult = await store.dispatch(
        toggleWordStatusThunk("toggle-me"),
      );
      expect(learnedResult.type).toBe(toggleWordStatusThunk.fulfilled.type);
      expect(firestoreMocks.updateDoc).toHaveBeenNthCalledWith(
        1,
        "mock-word-doc-ref",
        { status: "learned", progress: 100 },
      );
      expect(store.getState().dictionary.words[0]).toMatchObject({
        status: "learned",
        progress: 100,
      });

      // Второй вызов возвращает слово обратно в обучение и сбрасывает прогресс в 0.
      const learningResult = await store.dispatch(
        toggleWordStatusThunk("toggle-me"),
      );
      expect(learningResult.type).toBe(toggleWordStatusThunk.fulfilled.type);
      expect(firestoreMocks.updateDoc).toHaveBeenNthCalledWith(
        2,
        "mock-word-doc-ref",
        { status: "learning", progress: 0 },
      );
      expect(store.getState().dictionary.words[0]).toMatchObject({
        status: "learning",
        progress: 0,
      });
    });

    it("не переключает статус, если слова нет в состоянии словаря", async () => {
      // Словарь пуст — thunk должен вернуть rejected и не вызывать `updateDoc`.
      const store = createTestStore({ userId: "user-1" });

      const result = await store.dispatch(toggleWordStatusThunk("missing-word"));

      expect(result.type).toBe(toggleWordStatusThunk.rejected.type);
      expect(result.payload).toBe("Слово не найдено в стейте");
      expect(firestoreMocks.updateDoc).not.toHaveBeenCalled();
    });

    it("не меняет статус слова в стейте, если Firestore updateDoc вернул ошибку", async () => {
      // Если обновление документа в Firestore упало, локальный стейт должен остаться
      // в прежнем состоянии без ложного переключения статуса.
      const store = createTestStore({
        words: [makeWord("toggle-error", { progress: 50, status: "learning" })],
      });
      firestoreMocks.updateDoc.mockRejectedValueOnce(new Error("Network failure"));

      const result = await store.dispatch(
        toggleWordStatusThunk("toggle-error"),
      );

      expect(result.type).toBe(toggleWordStatusThunk.rejected.type);
      expect(store.getState().dictionary.words[0]).toMatchObject({
        id: "toggle-error",
        progress: 50,
        status: "learning",
      });
    });
  });
});
