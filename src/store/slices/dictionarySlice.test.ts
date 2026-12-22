import { configureStore } from "@reduxjs/toolkit";
import type { IWord } from "@/core/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// vi.hoisted создаёт моки до импорта dictionarySlice, потому что Vitest
// поднимает объявления vi.mock выше импортов. Это даёт тестам доступ к тем же
// функциям-мокам, которые будут вызваны внутри thunk'ов.
const firestoreMocks = vi.hoisted(() => ({
  addDoc: vi.fn(),
  collection: vi.fn(),
  deleteDoc: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn(),
  updateDoc: vi.fn(),
  where: vi.fn(),
}));
const aiServiceMock = vi.hoisted(() => ({
  getImageForWord: vi.fn(),
}));
const supabaseMocks = vi.hoisted(() => ({
  deleteWordImage: vi.fn(),
  uploadWordImage: vi.fn(),
}));
const notificationMock = vi.hoisted(() => ({
  showNotificationWithTimeout: vi.fn(
    (payload: {
      text: string;
      type: "success" | "error" | "warning" | "info";
    }) => ({
      type: "ui/testNotification",
      payload,
    }),
  ),
}));

// Подменяем экземпляр Firebase, чтобы модуль словаря мог импортироваться
// без конфигурации реального проекта Firebase.
vi.mock("@/core/firebase", () => ({ db: {} }));
// Генерация картинок в тестах управляется вручную через aiServiceMock.
vi.mock("@/core/services/aiService", () => ({
  aiService: aiServiceMock,
}));
// Загрузка картинки в Supabase также заменена управляемым мок-ответом.
vi.mock("@/core/supabase", () => supabaseMocks);
// Все используемые срезом функции Firestore заменены функциями из firestoreMocks.
vi.mock("firebase/firestore", () => firestoreMocks);
// Не запускаем таймер уведомления на три секунды: для тестов возвращаем
// обычное Redux-действие, которое можно безопасно обработать тестовым store.
vi.mock("./uiSlice", () => notificationMock);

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

// Store должен содержать ui-срез, чтобы его форма совпадала с RootState,
// который ожидают thunk'и. Само состояние интерфейса здесь не проверяется,
// поэтому reducer оставляет переданное состояние без изменений.
function testUIReducer(
  state: TestUIState = { activeTab: "learn", notification: null },
): TestUIState {
  return state;
}

function makeWord(id: string, progress = 0): IWord {
  return {
    id,
    // Остальные обязательные поля нужны, чтобы объект соответствовал IWord.
    english: `word-${id}`,
    russian: `слово-${id}`,
    context: `Пример ${id}`,
    progress,
    // По правилам приложения слово со 100% прогресса считается изученным.
    status: progress >= 100 ? "learned" : "learning",
    // Фиксированная дата делает тестовые данные предсказуемыми.
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function createTestStore(options: {
  userId?: string | null;
  words?: IWord[];
} = {}) {
  // Собираем из настоящих редьюсеров минимальный store с той же структурой,
  // которую thunk'и ожидают в приложении: auth, dictionary, ui и training.
  const store = configureStore({
    reducer: {
      auth: authReducer,
      dictionary: dictionaryReducer,
      ui: testUIReducer,
      training: trainingReducer,
    },
  });
  // По умолчанию тест запускается от авторизованного пользователя.
  // null позволяет явно проверить поведение без пользователя.
  const userId = options.userId === undefined ? "user-1" : options.userId;

  // Thunk'и получают uid через getState().auth.user, поэтому устанавливаем
  // пользователя настоящим action creator'ом из authSlice.
  if (userId !== null) {
    store.dispatch(
      setUser({ uid: userId, email: "user@example.com", isAnonymous: false }),
    );
  }

  // Некоторые сценарии требуют заранее заполненного словаря. Добавляем слова
  // готовым fulfilled-действием, чтобы не запускать отдельный запрос Firestore.
  if (options.words) {
    store.dispatch(fetchWordsThunk.fulfilled(options.words, "seed-words"));
  }

  return store;
}

function makeFirestoreSnapshot(words: IWord[]) {
  // Эмулируем только используемую thunk'ом часть Firestore QuerySnapshot:
  // каждый документ имеет id и data(), возвращающий поля слова без id.
  const documents = words.map((word) => ({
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
    forEach(callback: (document: (typeof documents)[number]) => void) {
      documents.forEach(callback);
    },
  };
}

function createDeferred<T>() {
  // Даёт тесту самому выбрать момент ответа Firestore: сначала проверить
  // состояние loading, затем разрешить Promise и проверить загруженные данные.
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

beforeEach(() => {
  // Сбрасываем и историю вызовов, и ответы моков, чтобы предыдущий тест
  // не мог повлиять на следующий.
  vi.resetAllMocks();
  // После сброса возвращаем заглушку, заменяющую реальный таймер уведомления.
  notificationMock.showNotificationWithTimeout.mockImplementation((payload) => ({
    type: "ui/testNotification",
    payload,
  }));

  // Настраиваем типичные результаты построения Firestore-запроса.
  firestoreMocks.collection.mockReturnValue("words-collection");
  firestoreMocks.where.mockReturnValue("user-filter");
  firestoreMocks.query.mockReturnValue("words-query");
  firestoreMocks.doc.mockReturnValue("word-document");
  // Firestore updateDoc завершается успешно и не возвращает значения.
  firestoreMocks.updateDoc.mockResolvedValue(undefined);
  // По умолчанию Supabase возвращает ссылку на загруженное изображение.
  // Тесты могут заменить её для конкретного сценария.
  supabaseMocks.uploadWordImage.mockResolvedValue(
    "https://images.example/word.png",
  );
});

afterEach(() => {
  // Очищаем историю вызовов после теста, чтобы её нельзя было случайно
  // использовать при отладке или добавлении последующих сценариев.
  vi.clearAllMocks();
});

describe("срез словаря", () => {
  it("обрезает пробелы в имени нового профиля и очищает его слова", () => {
    // Загружаем исходное слово через fulfilled-действие thunk'а.
    // Сам thunk не запускается: редьюсер получает только готовое действие,
    // поэтому Firestore и другие внешние сервисы не вызываются.
    const initialState = dictionaryReducer(
      undefined,
      fetchWordsThunk.fulfilled([makeWord("1")], "request-1"),
    );

    // Имя профиля передаётся с пробелами по краям.
    // Новый профиль должен сохраниться без них, стать текущим,
    // а прежние слова должны быть очищены.
    const nextState = dictionaryReducer(initialState, addProfile("  Работа  "));

    expect(nextState.profiles).toEqual(["Основной профиль", "Работа"]);
    expect(nextState.currentProfile).toBe("Работа");
    expect(nextState.words).toEqual([]);

    // Повторное добавление того же профиля после обрезки пробелов
    // не должно сбрасывать список слов.
    const duplicateState = dictionaryReducer(
      { ...nextState, words: [makeWord("2")] },
      addProfile(" Работа "),
    );
    expect(duplicateState.words).toEqual([makeWord("2")]);

    // Пустое после обрезки имя игнорируется и не добавляет профиль.
    const emptyNameState = dictionaryReducer(
      duplicateState,
      addProfile("   "),
    );
    expect(emptyNameState.profiles).toEqual(nextState.profiles);
  });

  it("меняет прогресс шагами по 25, ограничивает его и обновляет статус", () => {
    const words = [
      // Улучшение с 75% проверяет верхнюю границу и переход в «изучено».
      makeWord("upgrade-to-learned", 75),
      // Ухудшение с 0% проверяет нижнюю границу.
      makeWord("downgrade-to-zero", 0),
      // Обычное улучшение должно прибавить ровно 25%.
      makeWord("upgrade", 25),
      // Для этого слова результата нет — оно должно остаться без изменений.
      makeWord("untouched", 50),
    ];
    // fulfilled-действие задаёт исходный список так, как будто слова уже
    // загружены; сам запрос к Firestore здесь не выполняется.
    const state = dictionaryReducer(
      undefined,
      fetchWordsThunk.fulfilled(words, "request-1"),
    );
    const results = [
      // Прогресс должен вырасти до 100%, а статус стать «изучено».
      { wordId: "upgrade-to-learned", action: "upgrade" as const },
      // Прогресс не должен стать отрицательным после ухудшения.
      { wordId: "downgrade-to-zero", action: "downgrade" as const },
      // Проверяем обычное увеличение с 25% до 50%.
      { wordId: "upgrade", action: "upgrade" as const },
    ];

    // Обрабатываем результат завершённой тренировки через редьюсер.
    // Это проверяет обновление состояния без запуска асинхронного thunk'а.
    const nextState = dictionaryReducer(
      state,
      finishTrainingWordsThunk.fulfilled(results, "request-2", results),
    );

    // Проверяем граничные значения, расчёт шага и то,
    // что слово без результата тренировки не изменилось.
    expect(nextState.words).toMatchObject([
      { id: "upgrade-to-learned", progress: 100, status: "learned" },
      { id: "downgrade-to-zero", progress: 0, status: "learning" },
      { id: "upgrade", progress: 50, status: "learning" },
      { id: "untouched", progress: 50, status: "learning" },
    ]);
  });

  it("загружает слова текущего пользователя и показывает состояние загрузки", async () => {
    // В ответе Firestore документы намеренно идут в обратном порядке:
    // thunk должен сам отсортировать их от новых к старым.
    const newestWord = makeWord("newest", 25);
    newestWord.createdAt = "2026-02-01T00:00:00.000Z";
    const oldestWord = makeWord("oldest", 0);
    oldestWord.createdAt = "2026-01-01T00:00:00.000Z";
    const firestoreResponse = createDeferred<
      ReturnType<typeof makeFirestoreSnapshot>
    >();
    firestoreMocks.getDocs.mockReturnValue(firestoreResponse.promise);
    // В store есть авторизованный пользователь user-1; именно его uid
    // должен попасть в условие Firestore-запроса.
    const store = createTestStore();

    // dispatch запускает весь thunk: он отправляет pending и начинает запрос.
    // Promise запроса пока не разрешён, поэтому можно проверить промежуточный
    // статус загрузки до получения документов.
    const request = store.dispatch(fetchWordsThunk());
    expect(store.getState().dictionary.status).toBe("loading");

    // Имитируем ответ Firestore с двумя документами и ожидаем завершения thunk.
    firestoreResponse.resolve(makeFirestoreSnapshot([oldestWord, newestWord]));
    const result = await request;

    // fulfilled подтверждает успешное завершение thunk'а.
    expect(result.type).toBe(fetchWordsThunk.fulfilled.type);
    // Проверяем, что запрос читает коллекцию words и выбирает документы
    // только текущего пользователя, после чего передаёт запрос в getDocs.
    expect(firestoreMocks.collection).toHaveBeenCalledWith({}, "words");
    expect(firestoreMocks.where).toHaveBeenCalledWith(
      "userId",
      "==",
      "user-1",
    );
    expect(firestoreMocks.getDocs).toHaveBeenCalledWith("words-query");
    // После успеха статус возвращается в idle, а слова лежат в правильном
    // порядке: сначала newest, хотя в фикстуре он был вторым.
    expect(store.getState().dictionary).toMatchObject({
      status: "idle",
      words: [{ id: "newest" }, { id: "oldest" }],
    });
  });

  it("отклоняет загрузку слов, если пользователь не авторизован", async () => {
    // Создаём store без пользователя — uid в auth-состоянии будет отсутствовать.
    const store = createTestStore({ userId: null });

    // Проверяем реальный thunk: без uid он должен отклонить запрос до обращения
    // к Firestore и перевести статус словаря в failed.
    const result = await store.dispatch(fetchWordsThunk());

    expect(result.type).toBe(fetchWordsThunk.rejected.type);
    expect(result.payload).toBe("Пользователь не авторизован");
    expect(firestoreMocks.getDocs).not.toHaveBeenCalled();
    expect(store.getState().dictionary.status).toBe("failed");
  });

  it("сохраняет слово без изображения и обрезает пробелы в полях", async () => {
    // Firestore вернёт этот id после добавления документа.
    firestoreMocks.addDoc.mockResolvedValue({ id: "saved-word" });
    const store = createTestStore();

    // needImage не задан, поэтому генерация картинки должна быть пропущена.
    // Пробелы в текстовых полях должны удалиться перед записью.
    const result = await store.dispatch(
      saveWordThunk({
        english: "  apple  ",
        russian: "  яблоко  ",
        context: "  I ate an apple.  ",
      }),
    );

    // Успешный результат thunk'а подтверждает, что запись завершилась.
    expect(result.type).toBe(saveWordThunk.fulfilled.type);
    // Проверяем именно отправленные в Firestore данные: uid владельца,
    // очищенные текстовые значения и значения по умолчанию нового слова.
    expect(firestoreMocks.addDoc).toHaveBeenCalledWith(
      "words-collection",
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
    // При отсутствии needImage сервис генерации не должен вызываться вовсе.
    expect(aiServiceMock.getImageForWord).not.toHaveBeenCalled();
    // fulfilled-редьюсер добавляет новое слово в начало списка и удаляет
    // служебное поле isImageFailed из сохранённого состояния.
    expect(store.getState().dictionary.words[0]).toMatchObject({
      id: "saved-word",
      english: "apple",
      russian: "яблоко",
      context: "I ate an apple.",
      imageUrl: "",
      progress: 0,
      status: "learning",
    });
    // Успешное сохранение должно запросить уведомление об успехе.
    expect(notificationMock.showNotificationWithTimeout).toHaveBeenCalledWith({
      text: "Слово успешно добавлено!",
      type: "success",
    });
  });

  it("генерирует и сохраняет изображение вместе со словом", async () => {
    // Подготавливаем последовательные ответы: AI возвращает base64,
    // Supabase загружает его и возвращает публичный URL, Firestore — id слова.
    firestoreMocks.addDoc.mockResolvedValue({ id: "word-with-image" });
    aiServiceMock.getImageForWord.mockResolvedValue("base64-image");
    supabaseMocks.uploadWordImage.mockResolvedValue(
      "https://images.example/apple.png",
    );
    const store = createTestStore();

    // Передаём visualPrompt и включаем генерацию изображения.
    const result = await store.dispatch(
      saveWordThunk({
        english: "  Red Apple  ",
        russian: "Красное яблоко",
        context: "A red apple.",
        needImage: true,
        visualPrompt: "A red apple on a table",
      }),
    );

    // Внешние шаги выполнены по цепочке: AI получает исходные аргументы,
    // имя файла очищается до безопасного вида, а результат сохраняется в слове.
    expect(result.type).toBe(saveWordThunk.fulfilled.type);
    expect(aiServiceMock.getImageForWord).toHaveBeenCalledWith(
      "A red apple on a table",
      "  Red Apple  ",
    );
    expect(supabaseMocks.uploadWordImage).toHaveBeenCalledWith(
      "base64-image",
      "red_apple",
    );
    // Проверяем, что Firestore получает готовый URL, а не base64-данные.
    expect(firestoreMocks.addDoc).toHaveBeenCalledWith(
      "words-collection",
      expect.objectContaining({
        english: "Red Apple",
        imageUrl: "https://images.example/apple.png",
      }),
    );
    // Проверяем и состояние Redux после fulfilled-действия: картинка прикреплена
    // к новому слову в словаре.
    expect(store.getState().dictionary.words[0].imageUrl).toBe(
      "https://images.example/apple.png",
    );
  });

  it("сохраняет слово, даже если генерация изображения не удалась", async () => {
    // AI вернёт пустой результат вместо изображения, но Firestore всё равно
    // должен успешно создать документ слова.
    firestoreMocks.addDoc.mockResolvedValue({ id: "word-without-image" });
    aiServiceMock.getImageForWord.mockResolvedValue(null);
    const store = createTestStore();

    const result = await store.dispatch(
      saveWordThunk({
        english: "tree",
        russian: "дерево",
        context: "A tall tree.",
        needImage: true,
      }),
    );

    // Ошибка необязательного шага генерации не должна отменять сохранение слова.
    expect(result.type).toBe(saveWordThunk.fulfilled.type);
    expect(firestoreMocks.addDoc).toHaveBeenCalledWith(
      "words-collection",
      expect.objectContaining({ english: "tree", imageUrl: "" }),
    );
    expect(store.getState().dictionary.words[0].id).toBe("word-without-image");
    // Пользователь должен получить предупреждение, а не сообщение об ошибке
    // сохранения: само слово добавлено, не удалось только изображение.
    expect(notificationMock.showNotificationWithTimeout).toHaveBeenCalledWith({
      text: "Слово добавлено, но картинка не сгенерировалась",
      type: "warning",
    });
  });

  it("переключает статус слова в обе стороны и сохраняет изменения", async () => {
    // Начинаем с существующего слова в состоянии словаря и подменяем ссылку
    // на соответствующий документ Firestore.
    const store = createTestStore({ words: [makeWord("toggle-me", 50)] });
    firestoreMocks.doc.mockReturnValue("word-document");

    // Слова в процессе изучения переходят в изученные со 100% прогрессом.
    const learnedResult = await store.dispatch(
      toggleWordStatusThunk("toggle-me"),
    );
    expect(learnedResult.type).toBe(toggleWordStatusThunk.fulfilled.type);
    expect(firestoreMocks.updateDoc).toHaveBeenNthCalledWith(
      1,
      "word-document",
      { status: "learned", progress: 100 },
    );
    // После успешного ответа fulfilled-редьюсер обновляет локальное состояние.
    expect(store.getState().dictionary.words[0]).toMatchObject({
      status: "learned",
      progress: 100,
    });

    // Повторное переключение возвращает слово в обучение и сбрасывает прогресс.
    const learningResult = await store.dispatch(
      toggleWordStatusThunk("toggle-me"),
    );
    expect(learningResult.type).toBe(toggleWordStatusThunk.fulfilled.type);
    expect(firestoreMocks.updateDoc).toHaveBeenNthCalledWith(
      2,
      "word-document",
      { status: "learning", progress: 0 },
    );
    expect(store.getState().dictionary.words[0]).toMatchObject({
      status: "learning",
      progress: 0,
    });
  });

  it("не переключает статус, если слова нет в состоянии словаря", async () => {
    // Store авторизован, но не содержит слово с указанным id.
    const store = createTestStore();

    // Thunk должен вернуть rejected-результат до создания ссылки на документ
    // и не пытаться обновить Firestore.
    const result = await store.dispatch(toggleWordStatusThunk("missing-word"));

    expect(result.type).toBe(toggleWordStatusThunk.rejected.type);
    expect(result.payload).toBe("Слово не найдено в стейте");
    expect(firestoreMocks.updateDoc).not.toHaveBeenCalled();
  });
});
