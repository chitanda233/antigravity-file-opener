/**
 * Native macOS top-level context menu host (`CodexMenuHostMac`) for Antigravity File Opener.
 *
 * Compiled automatically on first launch on macOS via `/usr/bin/clang`:
 *   clang -O2 -fobjc-arc -framework Cocoa CodexMenuHostMac.m -o CodexMenuHostMac
 *
 * Features:
 * - Uses `NSApplicationActivationPolicyAccessory` so NO Dock icon and NO Cmd+Tab entry ever appears.
 * - Renders a genuine macOS native vibrancy-blurred `NSMenu` at `[NSEvent mouseLocation]`,
 *   completely outside any sandboxed chat/sidecar `<iframe>` with zero layout shift.
 * - Syncs dark/light theme via `NSAppearanceNameDarkAqua` / `NSAppearanceNameAqua`.
 * - Extracts real Retina `.app` bundle icons via `NSWorkspace` + native SF Symbols.
 * - Speaks the exact same stdin/stdout Base64 UTF-8 JSON line protocol as `CodexMenuHost.cs`.
 */
#import <Cocoa/Cocoa.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

@interface MenuActionTarget : NSObject
@property (nonatomic, copy) NSString *chosenAction;
- (void)onMenuItemClick:(NSMenuItem *)sender;
@end

@implementation MenuActionTarget
- (void)onMenuItemClick:(NSMenuItem *)sender {
    id rep = [sender representedObject];
    if ([rep isKindOfClass:[NSString class]]) {
        self.chosenAction = (NSString *)rep;
    }
}
@end

static NSMutableDictionary<NSString *, NSImage *> *gIconCache = nil;

static NSString *ExtractAppBundlePath(NSString *path) {
    if (!path || path.length == 0) return nil;
    NSRange r = [path rangeOfString:@".app/" options:NSCaseInsensitiveSearch];
    if (r.location != NSNotFound) {
        return [path substringToIndex:r.location + 4];
    }
    if ([path.lowercaseString hasSuffix:@".app"]) {
        return path;
    }
    return path;
}

static NSImage *ResizeMenuIcon(NSImage *src) {
    if (!src) return nil;
    NSImage *copy = [src copy];
    [copy setSize:NSMakeSize(16, 16)];
    return copy;
}

static NSImage *GetAppOrSymbolIcon(NSString *appId, NSString *exePath, NSString *fallbackSymbol) {
    if (!gIconCache) gIconCache = [NSMutableDictionary dictionary];
    NSString *cacheKey = [NSString stringWithFormat:@"%@|%@|%@", appId ?: @"", exePath ?: @"", fallbackSymbol ?: @""];
    NSImage *cached = gIconCache[cacheKey];
    if (cached) return cached;

    NSFileManager *fm = [NSFileManager defaultManager];
    NSImage *result = nil;

    if ([appId isEqualToString:@"explorer"]) {
        NSString *finderPath = @"/System/Library/CoreServices/Finder.app";
        if ([fm fileExistsAtPath:finderPath]) {
            result = ResizeMenuIcon([[NSWorkspace sharedWorkspace] iconForFile:finderPath]);
        }
    } else if ([appId isEqualToString:@"terminal"] && (!exePath || exePath.length == 0)) {
        NSString *termPath = [fm fileExistsAtPath:@"/System/Applications/Utilities/Terminal.app"]
            ? @"/System/Applications/Utilities/Terminal.app"
            : @"/Applications/Utilities/Terminal.app";
        if ([fm fileExistsAtPath:termPath]) {
            result = ResizeMenuIcon([[NSWorkspace sharedWorkspace] iconForFile:termPath]);
        }
    } else if (exePath && exePath.length > 0) {
        NSString *bundlePath = ExtractAppBundlePath(exePath);
        if (bundlePath && [fm fileExistsAtPath:bundlePath]) {
            result = ResizeMenuIcon([[NSWorkspace sharedWorkspace] iconForFile:bundlePath]);
        }
    }

    if (!result && fallbackSymbol && fallbackSymbol.length > 0) {
        if (@available(macOS 11.0, *)) {
            NSImage *sym = [NSImage imageWithSystemSymbolName:fallbackSymbol accessibilityDescription:nil];
            if (sym) {
                NSImageSymbolConfiguration *cfg = [NSImageSymbolConfiguration configurationWithPointSize:13 weight:NSFontWeightRegular];
                result = [sym imageWithSymbolConfiguration:cfg] ?: sym;
            }
        }
    }

    if (result) {
        gIconCache[cacheKey] = result;
    }
    return result;
}

static NSMenuItem *CreateActionItem(
    NSString *title,
    NSString *actionId,
    NSImage *icon,
    BOOL enabled,
    MenuActionTarget *target
) {
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:title
                                                  action:(enabled && actionId ? @selector(onMenuItemClick:) : nil)
                                           keyEquivalent:@""];
    [item setTarget:(enabled && actionId ? target : nil)];
    [item setEnabled:enabled];
    if (actionId) [item setRepresentedObject:actionId];
    if (icon) [item setImage:icon];
    return item;
}

static NSString *ShowCodexMacMenu(NSDictionary *req) {
    NSString *theme = [req[@"theme"] isKindOfClass:[NSString class]] ? req[@"theme"] : @"dark";
    BOOL isDark = ![theme isEqualToString:@"light"];
    BOOL isDir = [req[@"isDir"] respondsToSelector:@selector(boolValue)] ? [req[@"isDir"] boolValue] : NO;
    BOOL exists = req[@"exists"] == nil || ([req[@"exists"] respondsToSelector:@selector(boolValue)] ? [req[@"exists"] boolValue] : YES);
    NSInteger lineNum = [req[@"line"] respondsToSelector:@selector(integerValue)] ? [req[@"line"] integerValue] : 0;

    NSMutableDictionary<NSString *, NSDictionary *> *appsMap = [NSMutableDictionary dictionary];
    if ([req[@"apps"] isKindOfClass:[NSArray class]]) {
        for (id entry in (NSArray *)req[@"apps"]) {
            if ([entry isKindOfClass:[NSDictionary class]]) {
                NSString *aid = entry[@"id"];
                if ([aid isKindOfClass:[NSString class]] && aid.length > 0) {
                    appsMap[aid] = entry;
                }
            }
        }
    }

    MenuActionTarget *target = [[MenuActionTarget alloc] init];
    target.chosenAction = @"";

    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"File Opener"];
    [menu setAutoenablesItems:NO];
    if (@available(macOS 10.14, *)) {
        NSAppearanceName appName = isDark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua;
        menu.appearance = [NSAppearance appearanceNamed:appName];
    }

    // 1. 打开文件 / 打开文件夹
    NSImage *openIco = isDir
        ? GetAppOrSymbolIcon(@"explorer", nil, @"folder")
        : GetAppOrSymbolIcon(@"file", nil, @"doc");
    [menu addItem:CreateActionItem(isDir ? @"打开文件夹" : @"打开文件", @"open_default", openIco, exists, target)];

    // 2. 在 VS Code 中打开
    NSDictionary *vsObj = appsMap[@"vscode"];
    BOOL vsAvail = vsObj == nil || ([vsObj[@"available"] respondsToSelector:@selector(boolValue)] && [vsObj[@"available"] boolValue]);
    NSString *vsExe = [vsObj[@"exe"] isKindOfClass:[NSString class]] ? vsObj[@"exe"] : nil;
    NSString *vsTitle = (!isDir && lineNum > 0)
        ? [NSString stringWithFormat:@"在 VS Code 中打开 (:%ld)", (long)lineNum]
        : @"在 VS Code 中打开";
    [menu addItem:CreateActionItem(vsTitle, @"vscode", GetAppOrSymbolIcon(@"vscode", vsExe, @"chevron.left.forwardslash.chevron.right"), exists && vsAvail, target)];

    // 3. 打开方式 >
    NSMenuItem *openWithRoot = [[NSMenuItem alloc] initWithTitle:@"打开方式" action:nil keyEquivalent:@""];
    [openWithRoot setEnabled:exists];
    [openWithRoot setImage:GetAppOrSymbolIcon(@"openwith", nil, @"arrow.up.right.square")];

    NSMenu *subMenu = [[NSMenu alloc] initWithTitle:@"打开方式"];
    [subMenu setAutoenablesItems:NO];
    if (@available(macOS 10.14, *)) {
        subMenu.appearance = menu.appearance;
    }

    NSArray<NSDictionary *> *subSpecs = @[
        @{ @"id": @"vscode", @"label": (!isDir && lineNum > 0) ? [NSString stringWithFormat:@"VS Code (:%ld)", (long)lineNum] : @"VS Code", @"sym": @"chevron.left.forwardslash.chevron.right", @"always": @NO },
        @{ @"id": @"cursor", @"label": (!isDir && lineNum > 0) ? [NSString stringWithFormat:@"Cursor (:%ld)", (long)lineNum] : @"Cursor", @"sym": @"cursorarrow.rays", @"always": @NO, @"hideIfMissing": @YES },
        @{ @"id": @"xcode", @"label": @"Xcode", @"sym": @"hammer", @"always": @NO, @"hideIfMissing": @YES },
        @{ @"id": @"antigravity", @"label": @"Antigravity", @"sym": @"sparkles", @"always": @NO },
        @{ @"id": @"agy_sidepane", @"label": @"AGY 侧栏预览", @"sym": @"sidebar.right", @"always": @YES },
        @{ @"id": @"github_desktop", @"label": @"GitHub Desktop", @"sym": @"arrow.triangle.branch", @"always": @NO },
        @{ @"id": @"default_app", @"label": @"Default app", @"sym": @"app.badge", @"always": @YES },
        @{ @"id": @"explorer", @"label": @"Finder", @"sym": @"folder", @"always": @YES },
        @{ @"id": @"terminal", @"label": @"Terminal", @"sym": @"terminal", @"always": @NO },
        @{ @"id": @"iterm", @"label": @"iTerm2", @"sym": @"terminal.fill", @"always": @NO, @"hideIfMissing": @YES },
    ];

    for (NSDictionary *spec in subSpecs) {
        NSString *sid = spec[@"id"];
        if (isDir && [sid isEqualToString:@"agy_sidepane"]) continue;
        BOOL always = [spec[@"always"] boolValue];
        NSDictionary *aObj = appsMap[sid];
        BOOL avail = always || (aObj != nil && [aObj[@"available"] respondsToSelector:@selector(boolValue)] && [aObj[@"available"] boolValue]);
        if (!avail && [spec[@"hideIfMissing"] boolValue]) continue;
        NSString *aExe = [aObj[@"exe"] isKindOfClass:[NSString class]] ? aObj[@"exe"] : nil;
        NSImage *ico = GetAppOrSymbolIcon(sid, aExe, spec[@"sym"]);
        [subMenu addItem:CreateActionItem(spec[@"label"], sid, ico, exists && avail, target)];
    }

    [openWithRoot setSubmenu:subMenu];
    [menu addItem:openWithRoot];

    [menu addItem:[NSMenuItem separatorItem]];

    // 4. 另存为...
    [menu addItem:CreateActionItem(isDir ? @"打包另存为 ZIP..." : @"另存为...", @"save_as", GetAppOrSymbolIcon(@"save", nil, @"square.and.arrow.down"), exists, target)];

    // 5. 复制路径 / 复制文件内容
    [menu addItem:CreateActionItem(@"复制路径", @"copy_path", GetAppOrSymbolIcon(@"copy", nil, @"doc.on.doc"), YES, target)];
    [menu addItem:CreateActionItem(@"复制文件内容", @"copy_content", GetAppOrSymbolIcon(@"copy_content", nil, @"doc.text"), !isDir && exists, target)];

    // 6. 在 Finder 中显示
    [menu addItem:CreateActionItem(@"在 Finder 中显示", @"reveal_in_explorer", GetAppOrSymbolIcon(@"explorer", nil, @"folder"), YES, target)];

    NSPoint mouseLoc = [NSEvent mouseLocation];
    [menu popUpMenuPositioningItem:nil atLocation:mouseLoc inView:nil];
    return target.chosenAction ?: @"";
}

static void EmitResult(NSInteger reqId, BOOL ok, NSString *action, NSString *errMsg) {
    NSMutableDictionary *dict = [NSMutableDictionary dictionary];
    dict[@"id"] = @(reqId);
    dict[@"ok"] = @(ok);
    dict[@"action"] = action ?: @"";
    if (errMsg && errMsg.length > 0) {
        dict[@"error"] = errMsg;
    }
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:dict options:0 error:nil];
    NSString *b64 = [jsonData base64EncodedStringWithOptions:0];
    fprintf(stdout, "RESULT:%s\n", [b64 UTF8String]);
    fflush(stdout);
}

int main(int argc, const char * argv[]) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        // Accessory policy: allows popping up top-level NSMenu while NEVER showing a Dock icon or Cmd+Tab entry!
        [app setActivationPolicy:NSApplicationActivationPolicyAccessory];

        fprintf(stdout, "READY\n");
        fflush(stdout);

        dispatch_async(dispatch_get_global_queue(DISPATCH_QUEUE_PRIORITY_DEFAULT, 0), ^{
            char *lineBuf = NULL;
            size_t lineCap = 0;
            ssize_t lineLen;

            while ((lineLen = getline(&lineBuf, &lineCap, stdin)) != -1) {
                @autoreleasepool {
                    while (lineLen > 0 && (lineBuf[lineLen - 1] == '\n' || lineBuf[lineLen - 1] == '\r' || lineBuf[lineLen - 1] == ' ')) {
                        lineBuf[--lineLen] = '\0';
                    }
                    if (lineLen == 0) continue;

                    NSString *trimmed = [NSString stringWithUTF8String:lineBuf];
                    if (!trimmed || trimmed.length == 0) continue;

                    if ([trimmed isEqualToString:@"PING"]) {
                        fprintf(stdout, "PONG\n");
                        fflush(stdout);
                        continue;
                    }

                    if ([trimmed hasPrefix:@"PRELOAD:"]) {
                        NSString *b64 = [trimmed substringFromIndex:8];
                        NSData *raw = [[NSData alloc] initWithBase64EncodedString:b64 options:NSDataBase64DecodingIgnoreUnknownCharacters];
                        if (raw) {
                            id arr = [NSJSONSerialization JSONObjectWithData:raw options:0 error:nil];
                            if ([arr isKindOfClass:[NSArray class]]) {
                                dispatch_async(dispatch_get_main_queue(), ^{
                                    for (id ep in (NSArray *)arr) {
                                        if ([ep isKindOfClass:[NSString class]]) {
                                            GetAppOrSymbolIcon(@"preload", (NSString *)ep, nil);
                                        }
                                    }
                                });
                            }
                        }
                        continue;
                    }

                    NSData *decoded = [[NSData alloc] initWithBase64EncodedString:trimmed options:NSDataBase64DecodingIgnoreUnknownCharacters];
                    if (!decoded) {
                        EmitResult(0, NO, @"", @"Invalid base64 payload");
                        continue;
                    }
                    NSError *jsonErr = nil;
                    id parsed = [NSJSONSerialization JSONObjectWithData:decoded options:0 error:&jsonErr];
                    if (![parsed isKindOfClass:[NSDictionary class]]) {
                        EmitResult(0, NO, @"", jsonErr.localizedDescription ?: @"Invalid JSON");
                        continue;
                    }

                    NSDictionary *req = (NSDictionary *)parsed;
                    NSInteger reqId = [req[@"id"] respondsToSelector:@selector(integerValue)] ? [req[@"id"] integerValue] : 0;

                    __block NSString *chosen = @"";
                    dispatch_sync(dispatch_get_main_queue(), ^{
                        chosen = ShowCodexMacMenu(req);
                    });
                    EmitResult(reqId, YES, chosen, nil);
                }
            }

            if (lineBuf) free(lineBuf);
            dispatch_async(dispatch_get_main_queue(), ^{
                [NSApp terminate:nil];
            });
        });

        [app run];
    }
    return 0;
}
