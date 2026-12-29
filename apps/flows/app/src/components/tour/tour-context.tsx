import type { ReactNode } from "react";
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";

import { useFlowsMessages } from "@/savia/core-messages";
import type { TourStep } from "./tour-steps";
import { TOUR_STEPS } from "./tour-steps";

const TourOverlay = lazy(() => import("./tour-overlay"));

interface TourContextType {
  isActive: boolean;
  currentStep: number;
  totalSteps: number;
  currentStepData: TourStep | null;
  next: () => void;
  prev: () => void;
  skip: () => void;
  start: () => void;
}

const TourContext = createContext<TourContextType | null>(null);

export function useTour() {
  const context = useContext(TourContext);
  if (!context) {
    throw new Error("useTour must be used within a TourProvider");
  }
  return context;
}

interface TourProviderProps {
  children: ReactNode;
}

/**
 * The tour is opt-in, and deliberately.
 *
 * It used to auto-start for anyone with no workflows, which meant the first
 * thing a new account saw was five steps naming the sidebar: Organization,
 * Workflows, Resources, Settings, Documentation. That is a map handed to
 * someone with nowhere to go — nobody signs up to find Settings. Where the
 * chrome lives is worth learning once you have something to keep in it, so it
 * waits behind the "Take a Tour" button until then.
 */
export function TourProvider({ children }: TourProviderProps) {
  const t = useFlowsMessages();
  const [isActive, setIsActive] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);

  const totalSteps = TOUR_STEPS.length;
  const currentStepData = TOUR_STEPS[currentStep] ?? null;

  const completeTour = useCallback(() => {
    setIsActive(false);
    setCurrentStep(0);
  }, []);

  const next = useCallback(() => {
    if (currentStep < totalSteps - 1) {
      setCurrentStep((prev) => prev + 1);
    } else {
      completeTour();
    }
  }, [currentStep, totalSteps, completeTour]);

  const prev = useCallback(() => {
    if (currentStep > 0) {
      setCurrentStep((prev) => prev - 1);
    }
  }, [currentStep]);

  const skip = useCallback(() => {
    completeTour();
  }, [completeTour]);

  const start = useCallback(() => {
    setCurrentStep(0);
    setIsActive(true);
  }, []);

  const value = useMemo(
    () => ({
      isActive,
      currentStep,
      totalSteps,
      currentStepData,
      next,
      prev,
      skip,
      start,
    }),
    [
      isActive,
      currentStep,
      totalSteps,
      currentStepData,
      next,
      prev,
      skip,
      start,
    ],
  );

  return (
    <TourContext.Provider value={value}>
      {children}
      {isActive && currentStepData && (
        <Suspense
          fallback={
            <div role="status" className="fixed bottom-4 right-4 z-60">
              <button type="button" onClick={skip}>
                {t("Cancel tour")}
              </button>
            </div>
          }
        >
          <TourOverlay
            step={currentStepData}
            stepNumber={currentStep + 1}
            totalSteps={totalSteps}
            onNext={next}
            onPrev={prev}
            onSkip={skip}
            isFirst={currentStep === 0}
            isLast={currentStep === totalSteps - 1}
          />
        </Suspense>
      )}
    </TourContext.Provider>
  );
}
