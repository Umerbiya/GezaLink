'use client';

import { parseRole } from '@Gezalink/core-sdk/roles';
import React from 'react';
import { Menu, Search, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuGroup,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { ThemeToggle } from '@/components/theme-toggle';
import { Sidebar } from './Sidebar';
import { useRouter } from '@/i18n/navigation';
import { authClient } from '@Gezalink/auth/client';
import { isRouteAllowed } from '@/lib/route-rules';

type InAppNotification = {
  id: string;
  template_id: string;
  title: string;
  body: string;
  deep_link: string | null;
  is_read: boolean;
  created_at: string;
};

interface TopBarProps {
  recipientId: string;
  initialNotifications: InAppNotification[];
  role: string;
  profileName: string;
  profileInitial: string;
}

export function TopBar({ recipientId, initialNotifications, role, profileName, profileInitial }: TopBarProps) {
  const router = useRouter();

  const handleLogout = async () => {
    // One shared client, same origin — no env vars to read and none to be
    // missing. The old code non-null-asserted two NEXT_PUBLIC_SUPABASE_* vars,
    // so a missing one threw inside the click handler and left the user signed in
    // with no feedback.
    await authClient.signOut();
    router.push('/auth/login');
  };

  return (
    <header className="h-16 flex-shrink-0 bg-background/80 backdrop-blur-md border-b border-border flex items-center justify-between px-4 sm:px-6 z-10">
      <div className="flex items-center flex-1 gap-4">
        <Sheet>
          <SheetTrigger className="md:hidden text-muted-foreground hover:text-foreground flex items-center justify-center p-2 rounded-md">
            <Menu className="h-5 w-5" />
          </SheetTrigger>
          <SheetContent side="left" className="p-0 w-64 bg-background border-r-border">
            <Sidebar role={role} profileName={profileName} profileInitial={profileInitial} className="flex md:hidden w-full h-full border-none" />
          </SheetContent>
        </Sheet>
        
        <div className="hidden sm:flex max-w-md w-full relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder="Search listings, users, or requirements..." 
            className="pl-9 h-9 bg-muted/50 border-border focus-visible:ring-primary text-foreground"
          />
        </div>
      </div>

      <div className="flex items-center gap-2">
        <ThemeToggle />
        {/* Live notification bell */}
        <NotificationBell
          recipientId={recipientId}
          initialNotifications={initialNotifications}
        />

        <DropdownMenu>
          <DropdownMenuTrigger className="relative h-8 w-8 rounded-full outline-none">
            <Avatar className="h-8 w-8 border border-border">
              <AvatarFallback className="bg-muted text-foreground">{profileInitial}</AvatarFallback>
            </Avatar>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-56 bg-background border-border" align="end">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="font-normal">
                <div className="flex flex-col space-y-1">
                  <p className="text-sm font-medium leading-none text-foreground">{profileName}</p>
                  <p className="text-xs leading-none text-muted-foreground">{parseRole(role) ?? 'user'}</p>
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator className="bg-border" />
              <DropdownMenuItem onClick={() => router.push('/admin/settings/account')} className="text-foreground focus:bg-muted focus:text-foreground cursor-pointer">
                <User className="mr-2 h-4 w-4" />
                <span>Profile</span>
              </DropdownMenuItem>
              {isRouteAllowed('/admin/settings', role) && (
                <DropdownMenuItem onClick={() => router.push('/admin/settings')} className="text-foreground focus:bg-muted focus:text-foreground cursor-pointer">
                  Settings
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:bg-destructive/10 focus:text-destructive cursor-pointer">
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
