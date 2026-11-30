import { useAppDispatch, useAppSelector } from "@/store";
import { setActiveTab } from "@/store/slices/uiSlice";
import { useMemo, useState } from "react";
import WordCard from "../WordCard/WordCard";
import styles from "./DictionaryList.module.scss";

// Типизируем возможные состояния фильтра
type FilterType = "all" | "learned" | "learning";

export default function DictionaryList() {
  const dispatch = useAppDispatch();

  // Локальное состояние для активного фильтра
  const [filter, setFilter] = useState<FilterType>("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Достаем данные словаря из Redux
  const { words, currentProfile } = useAppSelector((state) => state.dictionary);
  // Вычисляем аналитику на лету
  const totalCount = words.length;
  const learnedCount = words.filter((w) => w.status === "learned").length;
  const learningCount = totalCount - learnedCount;
  const normalizedSearchQuery = searchQuery.trim().toLowerCase();

  // Фильтруем список слов по статусу и поисковому запросу
  const filteredWords = useMemo(() => {
    return words.filter((word) => {
      const matchesFilter =
        filter === "learned"
          ? word.status === "learned"
          : filter === "learning"
            ? word.status !== "learned"
            : true;
      const matchesSearch =
        !normalizedSearchQuery ||
        word.english.toLowerCase().includes(normalizedSearchQuery) ||
        word.russian.toLowerCase().includes(normalizedSearchQuery);

      return matchesFilter && matchesSearch;
    });
  }, [words, filter, normalizedSearchQuery]);

  return (
    <div className={styles.container}>
      {/* Шапка компонента */}
      <div className={styles.headerRow}>
        <div>
          <h2 className={styles.title}>Ваш персональный словарь</h2>
          <p className={styles.subtitle}>
            База профиля: <strong>{currentProfile}</strong>
          </p>
        </div>
        <input
          type="search"
          className={styles.searchInput}
          placeholder="Поиск по словам..."
          aria-label="Поиск по английским словам и переводам"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
        />
        {/* Интерактивная строка фильтров */}
        <div className={styles.badgeRow}>
          <button
            type="button"
            onClick={() => setFilter("learned")}
            className={`${styles.badge} ${styles.emerald} ${
              filter === "learned" ? styles.active : ""
            }`}
          >
            Изучено: {learnedCount}
          </button>
          <button
            type="button"
            onClick={() => setFilter("learning")}
            className={`${styles.badge} ${styles.sky} ${
              filter === "learning" ? styles.active : ""
            }`}
          >
            В процессе: {learningCount}
          </button>
          <button
            type="button"
            onClick={() => setFilter("all")}
            className={`${styles.badge} ${styles.slate} ${
              filter === "all" ? styles.active : ""
            }`}
          >
            Всего: {totalCount}
          </button>
        </div>
      </div>

      {/* Основной контент */}
      {words.length === 0 ? (
        <div className={styles.emptyState}>
          <div className={styles.emptyIcon}>📚</div>
          <h3 className={styles.emptyTitle}>Ваш словарь пока пуст</h3>
          <p className={styles.emptyDesc}>
            Добавьте свои первые слова на английском с переводом в профиль
            &quot;{currentProfile}&quot;, чтобы начать тренировки.
          </p>
          <button
            onClick={() => dispatch(setActiveTab("add"))}
            className={styles.addFirstButton}
          >
            Добавить первое слово
          </button>
        </div>
      ) : filteredWords.length === 0 ? (
        // Дополнительный дружелюбный Empty State, если слова в словаре есть, но по данному фильтру пусто
        <div className={styles.emptyState}>
          <div className={styles.emptyIcon}>🔍</div>
          {normalizedSearchQuery ? (
            <>
              <h3 className={styles.emptyTitle}>Ничего не найдено</h3>
              <p className={styles.emptyDesc}>
                По запросу «{searchQuery.trim()}» слова не найдены.
              </p>
            </>
          ) : (
            <>
              <h3 className={styles.emptyTitle}>Нет слов в этой категории</h3>
              <p className={styles.emptyDesc}>
                У вас пока нет слов со статусом{" "}
                {filter === "learned" ? '"Изучено"' : '"В процессе"'}.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className={styles.grid}>
          {/* Рендерим отфильтрованный массив */}
          {filteredWords.map((word) => (
            <WordCard key={word.id} word={word} />
          ))}
        </div>
      )}
    </div>
  );
}
