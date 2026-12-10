import { forwardRef, useCallback } from "react";
import { BottomSheetBackdrop, BottomSheetModal, type BottomSheetBackdropProps } from "@gorhom/bottom-sheet";
import { useTheme } from "@rapidual/ui";
import { BookingFlow } from "./BookingFlow";

export const BookingSheet = forwardRef<BottomSheetModal, { onClose: () => void }>(function BookingSheet({ onClose }, ref) {
  const { colors } = useTheme();
  const backdrop = useCallback((props: BottomSheetBackdropProps) => (
    <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} opacity={0.5} />
  ), []);
  return (
    <BottomSheetModal
      ref={ref}
      snapPoints={["92%"]}
      enableDynamicSizing={false}
      enablePanDownToClose
      onDismiss={onClose}
      backdropComponent={backdrop}
      handleIndicatorStyle={{ width: 36, height: 5, backgroundColor: colors.line }}
      backgroundStyle={{ backgroundColor: colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28 }}
      accessibilityViewIsModal
    >
      <BookingFlow inSheet onClose={onClose} />
    </BottomSheetModal>
  );
});
