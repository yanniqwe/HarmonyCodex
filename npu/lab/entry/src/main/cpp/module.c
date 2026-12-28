#include <stdbool.h>
#include <stdlib.h>
#include <stdatomic.h>
#include <napi/native_api.h>

extern void duo_query(char *out,size_t capacity);
static atomic_flag busy=ATOMIC_FLAG_INIT;
typedef struct {napi_async_work work;napi_deferred deferred;char summary[128];} Query;
static void execute(napi_env env,void *data){
    (void)env;
    Query *query=(Query *)data;
    duo_query(query->summary,sizeof query->summary);
}
static void complete(napi_env env,napi_status status,void *data){
    Query *query=(Query *)data;
    napi_value value;
    if(status==napi_ok && napi_create_string_utf8(env,query->summary,NAPI_AUTO_LENGTH,&value)==napi_ok) {
        napi_resolve_deferred(env,query->deferred,value);
    } else {
        napi_get_undefined(env,&value);
        napi_reject_deferred(env,query->deferred,value);
    }
    napi_delete_async_work(env,query->work);
    free(query);
    atomic_flag_clear(&busy);
}
static napi_value query(napi_env env,napi_callback_info info){
    (void)info;
    if(atomic_flag_test_and_set(&busy)){napi_throw_error(env,NULL,"BUSY");return NULL;}
    Query *item=(Query *)calloc(1,sizeof(Query));
    napi_value result,label;
    if(!item||napi_create_promise(env,&item->deferred,&result)!=napi_ok||
        napi_create_string_utf8(env,"DuoNNRt",NAPI_AUTO_LENGTH,&label)!=napi_ok||
        napi_create_async_work(env,NULL,label,execute,complete,item,&item->work)!=napi_ok||
        napi_queue_async_work(env,item->work)!=napi_ok){
        if(item&&item->work)napi_delete_async_work(env,item->work);
        free(item);atomic_flag_clear(&busy);napi_throw_error(env,NULL,"START");return NULL;
    }
    return result;
}
static napi_value init(napi_env env,napi_value exports){
    napi_property_descriptor method={"query",NULL,query,NULL,NULL,NULL,napi_default,NULL};
    if(napi_define_properties(env,exports,1,&method)!=napi_ok)return NULL;
    return exports;
}
static napi_module addon={1,0,NULL,init,"duonnrt",NULL,{NULL}};
__attribute__((constructor)) static void registerModule(void){napi_module_register(&addon);}
