import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { User } from "lucide-react";

export function LoginButtons() {
  return (
    <div className="flex items-center space-x-2">
      <Link href="/auth/register">
        <Button variant="outline" size="sm" className="text-xs sm:text-sm px-2 sm:px-4" data-testid="button-signup">
          Sign Up
        </Button>
      </Link>
      <Link href="/auth/login">
        <Button size="sm" className="text-xs sm:text-sm px-2 sm:px-4" data-testid="button-signin">
          <User className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2" />
          Sign In
        </Button>
      </Link>
    </div>
  );
}
