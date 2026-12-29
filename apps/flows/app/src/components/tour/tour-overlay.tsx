import { TourSpotlight } from "./tour-spotlight";
import { TourStepPopover } from "./tour-step";
import type { TourStep } from "./tour-steps";

interface TourOverlayProps {
  step: TourStep;
  stepNumber: number;
  totalSteps: number;
  onNext: () => void;
  onPrev: () => void;
  onSkip: () => void;
  isFirst: boolean;
  isLast: boolean;
}

export default function TourOverlay(props: TourOverlayProps) {
  return (
    <TourSpotlight
      targetSelector={props.step.targetSelector}
      padding={props.step.spotlightPadding}
    >
      <TourStepPopover {...props} />
    </TourSpotlight>
  );
}
