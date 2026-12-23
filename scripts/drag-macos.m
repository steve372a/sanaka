// Loaded by Electron's main process. Use AppKit promises so Finder chooses the
// destination (including conflict renames) before the VM sends any bytes.
#import <AppKit/AppKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include <node_api.h>
#include <string.h>

@interface SNWrite : NSObject
@property NSInteger index;
@property(copy) NSString *path;
@property(strong) dispatch_semaphore_t finished;
@property(atomic) BOOL success;
@end
@implementation SNWrite
@end

static napi_value finish(napi_env env, napi_callback_info info) {
    size_t count=1;
    napi_value arg, nilValue;
    void *data=NULL;
    napi_get_cb_info(env,info,&count,&arg,NULL,&data);
    SNWrite *request=(__bridge SNWrite *)data;
    bool ok=false;
    if (count) napi_get_value_bool(env,arg,&ok);
    request.success=ok;
    dispatch_semaphore_signal(request.finished);
    napi_get_undefined(env,&nilValue);
    return nilValue;
}

static void releaseWrite(napi_env env, void *data, void *hint) {
    (void)CFBridgingRelease(data);
}

static void dispatchWrite(napi_env env, napi_value callback, void *context, void *data) {
    SNWrite *request=CFBridgingRelease(data);
    if (!env || !callback) { dispatch_semaphore_signal(request.finished); return; }
    napi_value args[3], receiver;
    napi_get_undefined(env,&receiver);
    napi_create_int32(env,(int32_t)request.index,&args[0]);
    napi_create_string_utf8(env,request.path.UTF8String,NAPI_AUTO_LENGTH,&args[1]);
    napi_create_function(env,"complete",NAPI_AUTO_LENGTH,finish,(__bridge void *)request,&args[2]);
    napi_add_finalizer(env,args[2],(__bridge_retained void *)request,releaseWrite,NULL,NULL);
    if (napi_call_function(env,receiver,callback,3,args,NULL)!=napi_ok) dispatch_semaphore_signal(request.finished);
}

@interface SNDrag : NSObject <NSDraggingSource,NSFilePromiseProviderDelegate>
@property(nonatomic,strong) NSOperationQueue *queue;
@property(nonatomic,copy) NSArray *items;
@property(nonatomic) napi_threadsafe_function callback;
@end

@implementation SNDrag
- (NSDragOperation)draggingSession:(NSDraggingSession *)session sourceOperationMaskForDraggingContext:(NSDraggingContext)context {
    return context==NSDraggingContextOutsideApplication ? NSDragOperationCopy : NSDragOperationNone;
}
- (BOOL)submit:(SNWrite *)request {
    @synchronized(self) {
        if (!_callback) return NO;
        void *payload=(__bridge_retained void *)request;
        if (napi_call_threadsafe_function(_callback,payload,napi_tsfn_nonblocking)==napi_ok) return YES;
        (void)CFBridgingRelease(payload);
        return NO;
    }
}
- (void)draggingSession:(NSDraggingSession *)session endedAtPoint:(NSPoint)point operation:(NSDragOperation)operation {
    if (operation==NSDragOperationNone) {
        SNWrite *cancel=[SNWrite new]; cancel.index=-1; cancel.path=@"";
        cancel.finished=dispatch_semaphore_create(0);
        [self submit:cancel];
    }
}
- (NSString *)filePromiseProvider:(NSFilePromiseProvider *)provider fileNameForType:(NSString *)type {
    return self.items[[provider.userInfo unsignedIntegerValue]][@"name"];
}
- (NSOperationQueue *)operationQueueForFilePromiseProvider:(NSFilePromiseProvider *)provider { return self.queue; }
- (void)filePromiseProvider:(NSFilePromiseProvider *)provider writePromiseToURL:(NSURL *)url completionHandler:(void (^)(NSError *))completion {
    NSError *error=nil;
    __block BOOL ok=NO;
    NSFileCoordinator *coordinator=[[NSFileCoordinator alloc] initWithFilePresenter:nil];
    [coordinator coordinateWritingItemAtURL:url options:0 error:&error byAccessor:^(NSURL *target) {
        if (!target.isFileURL) return;
        SNWrite *request=[SNWrite new];
        request.index=[provider.userInfo integerValue];
        request.path=target.path;
        request.finished=dispatch_semaphore_create(0);
        if (![self submit:request]) return;
        // The operation queue, never the main thread, waits for completion.
        while (dispatch_semaphore_wait(request.finished,dispatch_time(DISPATCH_TIME_NOW,NSEC_PER_SEC))) {
            @synchronized(self) { if (!_callback) return; }
        }
        ok=request.success;
    }];
    completion(ok ? nil : (error ?: [NSError errorWithDomain:NSCocoaErrorDomain code:NSFileWriteUnknownError userInfo:nil]));
}
@end

static NSMutableDictionary<NSNumber *, SNDrag *> *sessions;
static uint32_t sequence;
static napi_value begin(napi_env env, napi_callback_info info) {
    size_t count=3, length=0;
    napi_value args[3], result;
    napi_get_cb_info(env,info,&count,args,NULL,NULL);
    napi_get_undefined(env,&result);
    void *bytes=NULL;
    if (count!=3 || !NSThread.isMainThread || !(NSEvent.pressedMouseButtons & 1) ||
        napi_get_buffer_info(env,args[0],&bytes,&length)!=napi_ok || length!=sizeof(void *)) return result;
    void *pointer; memcpy(&pointer,bytes,sizeof(pointer));
    NSView *view=(__bridge NSView *)pointer;
    NSWindow *window=view.window;
    if (!window || napi_get_value_string_utf8(env,args[1],NULL,0,&length)!=napi_ok) return result;
    NSMutableData *json=[NSMutableData dataWithLength:length+1];
    napi_get_value_string_utf8(env,args[1],json.mutableBytes,json.length,&length);
    json.length=length;
    SNDrag *drag=[SNDrag new];
    drag.items=[NSJSONSerialization JSONObjectWithData:json options:0 error:NULL];
    if (!drag.items.count) return result;
    drag.queue=[NSOperationQueue new];drag.queue.maxConcurrentOperationCount=1;
    NSPoint location=[window mouseLocationOutsideOfEventStream];
    NSPoint p=[view convertPoint:location fromView:nil];
    NSEvent *event=[NSEvent mouseEventWithType:NSEventTypeLeftMouseDragged location:location
        modifierFlags:NSEvent.modifierFlags timestamp:NSProcessInfo.processInfo.systemUptime
        windowNumber:window.windowNumber context:nil eventNumber:0 clickCount:1 pressure:1];
    NSMutableArray *items=[NSMutableArray array];
    for (NSDictionary *item in drag.items) {
        NSString *name=item[@"name"];
        UTType *type=[item[@"dir"] boolValue] ? UTTypeFolder : ([UTType typeWithFilenameExtension:name.pathExtension] ?: UTTypeData);
        NSFilePromiseProvider *provider=[[NSFilePromiseProvider alloc] initWithFileType:type.identifier delegate:drag];
        provider.userInfo=@(items.count);
        NSDraggingItem *entry=[[NSDraggingItem alloc] initWithPasteboardWriter:provider];
        NSImage *icon=[NSWorkspace.sharedWorkspace iconForContentType:type];
        [entry setDraggingFrame:NSMakeRect(p.x-16,p.y-16,32,32) contents:icon];
        [items addObject:entry];
    }
    napi_value label;
    napi_create_string_utf8(env,"SanakaDrag",NAPI_AUTO_LENGTH,&label);
    napi_threadsafe_function cb;
    if (napi_create_threadsafe_function(env,args[2],NULL,label,0,1,NULL,NULL,NULL,dispatchWrite,&cb)!=napi_ok) return result;
    drag.callback=cb;
    napi_unref_threadsafe_function(env,cb);
    @try {
        NSDraggingSession *session=[view beginDraggingSessionWithItems:items event:event source:drag];
        session.draggingFormation=NSDraggingFormationStack;
        if (!sessions) sessions=[NSMutableDictionary dictionary];
        sessions[@(++sequence)]=drag;
        napi_create_uint32(env,sequence,&result);
    } @catch (NSException *exception) {
        napi_release_threadsafe_function(cb,napi_tsfn_abort);
        napi_throw_error(env,NULL,"Unable to start AppKit drag");
        return NULL;
    }
    return result;
}
static napi_value end(napi_env env,napi_callback_info info) {
    size_t count=1; napi_value arg,result;uint32_t key=0;
    napi_get_cb_info(env,info,&count,&arg,NULL,NULL);
    if (count) napi_get_value_uint32(env,arg,&key);
    SNDrag *drag=sessions[@(key)];
    @synchronized(drag) {
        if (drag.callback) napi_release_threadsafe_function(drag.callback,napi_tsfn_release);
        drag.callback=NULL;
    }
    [sessions removeObjectForKey:@(key)];
    napi_get_undefined(env,&result);return result;
}
static napi_value init(napi_env env,napi_value exports) {
    napi_value fn;
    napi_create_function(env,"begin",NAPI_AUTO_LENGTH,begin,NULL,&fn);napi_set_named_property(env,exports,"begin",fn);
    napi_create_function(env,"end",NAPI_AUTO_LENGTH,end,NULL,&fn);napi_set_named_property(env,exports,"end",fn);
    return exports;
}
NAPI_MODULE(sanaka_drag,init)
