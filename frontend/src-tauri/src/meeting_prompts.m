// Local, read-only macOS Calendar and input activity bridge.
// Tauri calls into these functions on a blocking worker, never on the main thread.
#import <CoreAudio/CoreAudio.h>
#import <EventKit/EventKit.h>
#import <Foundation/Foundation.h>
#import <CommonCrypto/CommonDigest.h>
#include <stdlib.h>
#include <string.h>

static char *encode(NSArray *rows) {
    NSData *json = [NSJSONSerialization dataWithJSONObject:rows options:0 error:nil];
    if (!json) return NULL;
    return strndup(json.bytes, json.length);
}

// Only the explicit Settings action may cause a system permission dialog.
char *bearings_events(bool request, bool includeTitles) {
    @autoreleasepool {
        if (@available(macOS 14.0, *)) {
            EKAuthorizationStatus status = [EKEventStore authorizationStatusForEntityType:EKEntityTypeEvent];
            if (status != EKAuthorizationStatusFullAccess && !request) return NULL;
            EKEventStore *store = [[EKEventStore alloc] init];
            if (status == EKAuthorizationStatusNotDetermined || status == EKAuthorizationStatusWriteOnly) {
                dispatch_semaphore_t done = dispatch_semaphore_create(0);
                [store requestFullAccessToEventsWithCompletion:^(BOOL granted, NSError *error) {
                    (void)granted;
                    (void)error;
                    dispatch_semaphore_signal(done);
                }];
                if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 120 * NSEC_PER_SEC))) return NULL;
                status = [EKEventStore authorizationStatusForEntityType:EKEntityTypeEvent];
            }
            if (status != EKAuthorizationStatusFullAccess) return NULL;
            NSDate *now = NSDate.date;
            NSPredicate *range = [store predicateForEventsWithStartDate:now
                endDate:[now dateByAddingTimeInterval:24 * 3600] calendars:nil];
            NSArray *events = [[store eventsMatchingPredicate:range]
                sortedArrayUsingSelector:@selector(compareStartDateWithEvent:)];
            NSMutableArray *rows = [NSMutableArray array];
            for (EKEvent *event in events) {
                if (event.allDay || event.status == EKEventStatusCanceled ||
                    [event.endDate compare:now] != NSOrderedDescending) continue;
                BOOL declined = NO;
                for (EKParticipant *person in event.attendees) {
                    if (person.currentUser && person.participantStatus == EKParticipantStatusDeclined) {
                        declined = YES;
                        break;
                    }
                }
                if (declined) continue;
                NSString *key = [NSString stringWithFormat:@"%@-%.0f", event.calendarItemIdentifier, event.startDate.timeIntervalSince1970];
                NSData *bytes = [key dataUsingEncoding:NSUTF8StringEncoding];
                unsigned char hash[CC_SHA256_DIGEST_LENGTH];
                CC_SHA256(bytes.bytes, (CC_LONG)bytes.length, hash);
                NSString *opaque = [[NSData dataWithBytes:hash length:sizeof(hash)] base64EncodedStringWithOptions:0];
                [rows addObject:@{@"key": opaque, @"title": includeTitles ? event.title ?: @"Calendar event" : @"Calendar event",
                    @"start": @(event.startDate.timeIntervalSince1970 * 1000),
                    @"end": @(event.endDate.timeIntervalSince1970 * 1000),
                    @"attendees": @(event.attendees.count)}];
                if (rows.count == 100) break;
            }
            return encode(rows);
        }
        return NULL;
    }
}

static BOOL matches(NSString *bundle, NSString *base) {
    return [bundle isEqualToString:base] || [bundle hasPrefix:[base stringByAppendingString:@"."]];
}

static NSString *meetingApp(NSString *bundle) {
    if (matches(bundle, @"us.zoom.xos") || matches(bundle, @"us.zoom.caphost")) return @"Zoom";
    if (matches(bundle, @"com.microsoft.teams") || matches(bundle, @"com.microsoft.teams2")) return @"Teams";
    // A browser microphone can belong to Meet or another service. Never read tabs, URLs or window titles.
    if (matches(bundle, @"com.google.Chrome") || matches(bundle, @"com.microsoft.edgemac")
        || matches(bundle, @"org.mozilla.firefox") || matches(bundle, @"com.apple.Safari")
        || matches(bundle, @"com.brave.Browser")) return @"Browser";
    return nil;
}

static OSStatus readProperty(AudioObjectID obj, AudioObjectPropertySelector selector, UInt32 *size, void *out) {
    AudioObjectPropertyAddress address = {selector, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};
    return AudioObjectGetPropertyData(obj, &address, 0, NULL, size, out);
}

// A failed snapshot is unknown, never evidence that a call ended.
char *bearings_active_inputs(void) {
    @autoreleasepool {
        if (@available(macOS 14.2, *)) {
            AudioObjectPropertyAddress list = { kAudioHardwarePropertyProcessObjectList, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain };
            UInt32 size = 0;
            if (AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &list, 0, NULL, &size) != noErr || size == 0) return NULL;
            NSMutableData *data = [NSMutableData dataWithLength:size];
            if (readProperty(kAudioObjectSystemObject, list.mSelector, &size, data.mutableBytes) != noErr) return NULL;
            const AudioObjectID *ids = data.bytes;
            NSMutableOrderedSet *active = [NSMutableOrderedSet orderedSet];
            for (UInt32 i = 0; i < size / sizeof(*ids); i++) {
                UInt32 running = 0, bytes = sizeof(running);
                if (readProperty(ids[i], kAudioProcessPropertyIsRunningInput, &bytes, &running) != noErr) return NULL;
                if (!running) continue;
                CFStringRef bundle = NULL;
                bytes = sizeof(bundle);
                if (readProperty(ids[i], kAudioProcessPropertyBundleID, &bytes, &bundle) != noErr) return NULL;
                NSString *app = meetingApp(CFBridgingRelease(bundle));
                if (app) [active addObject:app];
            }
            return encode(active.array);
        }
        return NULL;
    }
}
