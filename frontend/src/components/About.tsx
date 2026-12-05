import React, { useState, useEffect } from "react";
import { getVersion } from '@tauri-apps/api/app';
import Image from 'next/image';
import { UpdateDialog } from "./UpdateDialog";
import { updateService, UpdateInfo } from '@/services/updateService';
import { Button } from './ui/button';
import { Loader2, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';


export function About() {
    const [currentVersion, setCurrentVersion] = useState<string>('0.5.0');
    const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
    const [isChecking, setIsChecking] = useState(false);
    const [showUpdateDialog, setShowUpdateDialog] = useState(false);

    useEffect(() => {
        // Get current version on mount
        getVersion().then(setCurrentVersion).catch(console.error);
    }, []);

    const handleCheckForUpdates = async () => {
        setIsChecking(true);
        try {
            const info = await updateService.checkForUpdates(true);
            setUpdateInfo(info);
            if (info.available) {
                setShowUpdateDialog(true);
            } else {
                toast.success('You are running the latest version');
            }
        } catch (error: any) {
            console.error('Failed to check for updates:', error);
            toast.error('Failed to check for updates: ' + (error.message || 'Unknown error'));
        } finally {
            setIsChecking(false);
        }
    };

    return (
        <div className="p-4 space-y-4 h-[80vh] overflow-y-auto">
            {/* Compact Header */}
            <div className="text-center">
                <div className="mb-3">
                    <Image
                        src="/logo.svg"
                        alt="Bearings Logo"
                        width={64}
                        height={64}
                        className="mx-auto"
                    />
                </div>
                <span className="text-sm text-gray-500"> v{currentVersion}</span>
                <p className="mt-1 text-sm text-foreground">
                    Bearings is an accessibility app that helps people who are deaf or hard of hearing follow and participate in conversations. It turns speech into readable text in real time.
                </p>
                <div className="mt-3">
                    <Button
                        onClick={handleCheckForUpdates}
                        disabled={isChecking}
                        variant="outline"
                        size="sm"
                        className="text-xs"
                    >
                        {isChecking ? (
                            <>
                                <Loader2 className="h-3 w-3 mr-2 animate-spin" />
                                Checking...
                            </>
                        ) : (
                            <>
                                <CheckCircle2 className="h-3 w-3 mr-2" />
                                Check for Updates
                            </>
                        )}
                    </Button>
                    {updateInfo?.available && (
                        <div className="mt-2 text-xs text-blue-600">
                            Update available: v{updateInfo.version}
                        </div>
                    )}
                </div>
            </div>

            <section className="space-y-2" aria-labelledby="about-highlights-heading">
                <h2 id="about-highlights-heading" className="text-base font-semibold text-foreground">Key highlights</h2>
                <ul className="grid gap-2">
                    <li className="rounded bg-muted p-3">
                        <h3 className="text-sm font-semibold text-foreground">Follow conversations in person and on calls</h3>
                        <p className="mt-1 text-sm text-muted-foreground">Use the microphone for in-person chats and meetings, and system audio for phone or video calls routed through your computer.</p>
                    </li>
                    <li className="rounded bg-muted p-3">
                        <h3 className="text-sm font-semibold text-foreground">Read along in real time</h3>
                        <p className="mt-1 text-sm text-muted-foreground">Follow the live transcript and see when the microphone and system audio are active.</p>
                    </li>
                    <li className="rounded bg-muted p-3">
                        <h3 className="text-sm font-semibold text-foreground">Participate with confidence</h3>
                        <p className="mt-1 text-sm text-muted-foreground">Look back at a question or detail as the conversation moves on, so you can stay engaged and ask for fewer repeats.</p>
                    </li>
                </ul>
            </section>

            {/* Coming Soon - Compact */}
            <div className="bg-blue-50 rounded p-3">
                <p className="text-s text-blue-800">
                    <span className="font-bold">Coming soon:</span> A library of on-device AI agents-automating follow-ups, action tracking, and more.
                </p>
            </div>

            <section className="text-center" aria-labelledby="about-feedback-heading">
                <h2 id="about-feedback-heading" className="text-base font-semibold text-foreground">Feedback and support</h2>
                <p className="mt-1 text-sm text-muted-foreground">Feedback and support options are coming soon.</p>
            </section>

            {/* Footer - Compact */}
            <div className="pt-2 border-t border-gray-200 text-center">
                <p className="text-xs text-gray-400">
                    Built by Zackriya Solutions
                </p>
            </div>

            {/* Update Dialog */}
            <UpdateDialog
                open={showUpdateDialog}
                onOpenChange={setShowUpdateDialog}
                updateInfo={updateInfo}
            />
        </div>

    )
}
