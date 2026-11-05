# QuickJS wrapper（wang.harlon.quickjs）：native 层按类名和方法名回调 Java（JSObjectCreator、
# QuickJSContext.callFunctionBack、JSCallFunction.call 等），R8 改名或裁掉就会在运行时崩溃。
# 库自带的 consumer 规则也是这样写的，这里再写一遍，免得以后换版本时漏掉。
-keep class com.whl.quickjs.** { *; }
-keepclasseswithmembers class * {
    native <methods>;
}
