import { CompletedCoursesManager } from "@/components/completed-courses/manager";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The completed-courses editor, opened from the header menu. The dialog is only
 * a shell; everything lives in `CompletedCoursesManager`, which is also embedded
 * on the degree page.
 */
export function CompletedCoursesDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>My completed courses</DialogTitle>
          <DialogDescription>
            These courses are highlighted green in prerequisite views. Grade is
            optional and is only used for prerequisites requiring a minimum %.
          </DialogDescription>
        </DialogHeader>

        <CompletedCoursesManager />
      </DialogContent>
    </Dialog>
  );
}
