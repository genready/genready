import { Link, useLocation } from "wouter";
import { useAuth, useLogout } from "@/hooks/use-auth";
import { useContent } from "@/hooks/use-content";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { LoginButtons } from "@/components/login-buttons";
import { Settings, User, LogOut, Brain, Shield, Menu, FileText, BookOpen, HelpCircle } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import logoImage from "@assets/genready-ai-logo-150px_1764620632963.png";

interface HeaderProps {
  hideLogo?: boolean;
  showMobileMenuButton?: boolean;
  onMobileMenuClick?: () => void;
}

export function Header({ hideLogo = false, showMobileMenuButton = false, onMobileMenuClick }: HeaderProps) {
  const [location] = useLocation();
  const { user, isAuthenticated, isAdmin, hasCmsAccess } = useAuth();
  const logout = useLogout();
  const { getContent } = useContent("global");
  const [logoError, setLogoError] = useState(false);

  const { data: logoData, isLoading: isLogoLoading } = useQuery<{ logoUrl: string | null }>({
    queryKey: ['/api/logo'],
  });

  useEffect(() => {
    setLogoError(false);
  }, [logoData?.logoUrl]);

  const currentLogo = (logoError || !logoData?.logoUrl) ? logoImage : logoData.logoUrl;

  const handleLogout = () => {
    logout.mutate();
  };

  return (
    <header>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Mobile menu button */}
          {showMobileMenuButton && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onMobileMenuClick}
              className="mr-2"
              data-testid="mobile-menu-button"
            >
              <Menu className="h-5 w-5" />
            </Button>
          )}
          
          {/* Logo and Title - hidden when sidebar provides it */}
          {!hideLogo && (
            <Link href="/" className="flex items-center space-x-3 hover:opacity-80 transition-opacity">
              {isLogoLoading ? (
                <div className="h-10 w-10 rounded bg-slate-200 animate-pulse" />
              ) : (
                <img 
                  src={currentLogo} 
                  alt="Gen Ready AI" 
                  className="h-10 w-10 object-contain"
                  data-testid="img-logo"
                  onError={() => setLogoError(true)}
                />
              )}
              <h1 className="text-xl font-bold text-slate-900">
                {getContent("header.title", "Gen Ready")}
              </h1>
            </Link>
          )}

          {/* Navigation */}
          <div className={`flex items-center space-x-6 ${hideLogo ? 'ml-auto' : ''}`}>
            {/* Main Navigation */}
            <nav className="hidden md:flex items-center space-x-6">
              <Link href="/blog" className={`font-medium transition-colors flex items-center space-x-1 ${
                location === '/blog' || location.startsWith('/blog/') ? 'text-blue-600' : 'text-slate-600 hover:text-slate-900'
              }`}>
                <BookOpen className="w-4 h-4" />
                <span>Blog</span>
              </Link>
              <Link href="/help" className={`font-medium transition-colors flex items-center space-x-1 ${
                location === '/help' || location.startsWith('/help/') ? 'text-blue-600' : 'text-slate-600 hover:text-slate-900'
              }`}>
                <HelpCircle className="w-4 h-4" />
                <span>Help</span>
              </Link>
              {hasCmsAccess && (
                <Link href="/cms" className={`font-medium transition-colors flex items-center space-x-1 ${
                  location === '/cms' ? 'text-blue-600' : 'text-slate-600 hover:text-slate-900'
                }`}>
                  <FileText className="w-4 h-4" />
                  <span>CMS</span>
                </Link>
              )}
              {isAdmin && (
                <Link href="/admin" className={`font-medium transition-colors flex items-center space-x-1 ${
                  location === '/admin' ? 'text-blue-600' : 'text-slate-600 hover:text-slate-900'
                }`}>
                  <Shield className="w-4 h-4" />
                  <span>Admin</span>
                </Link>
              )}
            </nav>

            {/* User Authentication */}
            {isAuthenticated ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="relative h-8 w-8 rounded-full">
                    <Avatar className="h-8 w-8">
                      <AvatarImage src={user?.avatar || undefined} alt={user?.name} />
                      <AvatarFallback>
                        {user?.name?.charAt(0)?.toUpperCase() || 'U'}
                      </AvatarFallback>
                    </Avatar>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-56" align="end" forceMount>
                  <div className="flex items-center justify-start gap-2 p-2">
                    <div className="flex flex-col space-y-1 leading-none">
                      <p className="font-medium">{user?.name}</p>
                      <p className="w-[200px] truncate text-sm text-muted-foreground">
                        {user?.email}
                      </p>
                      <Badge variant="outline" className="w-fit">
                        {user?.role}
                      </Badge>
                    </div>
                  </div>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => window.location.href = '/profile'} data-testid="dropdown-profile">
                    <User className="mr-2 h-4 w-4" />
                    <span>Profile</span>
                  </DropdownMenuItem>
                  {hasCmsAccess && (
                    <DropdownMenuItem onClick={() => window.location.href = '/cms'} data-testid="dropdown-cms">
                      <FileText className="mr-2 h-4 w-4" />
                      <span>Content Management</span>
                    </DropdownMenuItem>
                  )}
                  {isAdmin && (
                    <DropdownMenuItem onClick={() => window.location.href = '/admin'} data-testid="dropdown-admin">
                      <Shield className="mr-2 h-4 w-4" />
                      <span>Admin Panel</span>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem 
                    onClick={handleLogout}
                    disabled={logout.isPending}
                    data-testid="dropdown-logout"
                  >
                    <LogOut className="mr-2 h-4 w-4" />
                    <span>Sign out</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <LoginButtons />
            )}
          </div>
        </div>
      </div>
    </header>
  );
}