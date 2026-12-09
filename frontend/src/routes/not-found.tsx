import { Link } from "react-router-dom";
import { ArrowLeft, Compass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/states";

export default function NotFoundRoute() {
  return (
    <div className="mx-auto max-w-lg py-16">
      <EmptyState
        icon={<Compass className="size-4" aria-hidden />}
        title="No route here"
        description="That path is not part of the console. The book, the chain panel and the workbenches are one click away."
        action={
          <Button asChild size="sm">
            <Link to="/">
              <ArrowLeft className="size-3.5" aria-hidden />
              Back to the book
            </Link>
          </Button>
        }
      />
    </div>
  );
}
