"use client";

import { useAppSelector } from "@/store";
import { TrainingProvider, useTraining } from "@/components/training/context/TrainingContext";
import TrainingWelcome from "@/components/training/TrainingWelcome/TrainingWelcome";
import TrainingLayout from "@/components/training/TrainingLayout/TrainingLayout";
import StageCards from "@/components/training/StageCards/StageCards";
import Loader from "@/components/ui/Loader/Loader";
import styles from "./TrainingManager.module.scss";
import StageSelect from "../StageSelect/StageSelect";
import StageConstructor from "../StageConstructor/StageConstructor";
import StageAudioWrite from "../StageAudioWrite/StageAudioWrite";

// Вспомогательная функция для случайного перемешивания массива (Fisher-Yates Shuffle)
function getRandomElements<T>(array: T[], count: number): T[] {
  // Делаем копию массива, чтобы не мутировать исходный массив из Redux
  const shuffled = [...array];
  
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  return shuffled.slice(0, count);
}

function TrainingContent() {
  const { trainingSession, isSavingResults, startTraining } = useTraining();
  
  const allWords = useAppSelector((state) => state.dictionary.words);

  const handleStart = () => {
    // 1. Фильтруем слова (новые или в процессе изучения)
    const wordsToTrain = allWords.filter(
      (word) => word.status === "new" || word.status === "learning"
    );

    if (wordsToTrain.length === 0) {
      alert("У вас нет новых слов или слов на изучении для запуска тренировки!");
      return;
    }

    // 2. Берем до 6 случайных слов в случайном порядке
    const sessionWords = getRandomElements(wordsToTrain, 6);

    startTraining(sessionWords);
  };

  return (
    <div className={styles.wrapper}>
      {isSavingResults ? (
        <div className={styles.resultsLoading} role="status" aria-live="polite">
          <Loader />
          <p>Сохраняем результаты тренировки...</p>
        </div>
      ) : !trainingSession ? (
        <TrainingWelcome
          currentProfile="Английский для начинающих"
          startTraining={handleStart}
        />
      ) : (
        <TrainingLayout>
          {trainingSession.stage === 1 && <StageCards />}
          {trainingSession.stage === 2 && <StageSelect />}
          {trainingSession.stage === 3 && <StageConstructor />}
          {trainingSession.stage === 4 && <StageAudioWrite />}
        </TrainingLayout>
      )}
    </div>
  );
}

export default function TrainingManager() {
  return (
    <TrainingProvider>
      <TrainingContent />
    </TrainingProvider>
  );
}