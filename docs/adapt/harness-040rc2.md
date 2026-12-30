# Harness 0.4.0-rc.2 与 0.16.0 ARM64 发布衔接

## 发布身份与构建入口

本次目标为 `versionName=0.16.0`、`versionCode=96`、`applicationId=com.harness.shell`，交付 ARM64 release APK。新包名对应独立的 Android 应用数据目录。

发布工作流从所选 ref 的实际提交构建，`expected_sha` 须同时匹配事件提交、工作流提交和检出提交。构建读取合同内的上游 tag 与 commit，通过现有固定输入校验后执行快照、插件注入、门禁与 release 组装。实现见 [release-arm64.yml](../../.github/workflows/release-arm64.yml)。

## 输入锁与 ABI 范围

上游身份由 [contract.json](../../scripts/contract.json) 和当前兼容文件名 [harness-040rc1.json](../../scripts/source-build/harness-040rc1.json) 提供。rc2 锁生成与验收结果由升级任务落地，提交、锁文件摘要和 npm 资产摘要以提交后的真源及检查输出为准。

ARM64 发布链拉取 ARM64 `base-usr` 与公共 `base-dsh`，复用当前树快照构建流程。Bionilux 输入准备会校验固定正式发布的两种 loader 和完整清单，终端组装按当前 ABI 暂存 loader，并通过 `nativeControlAbis=arm64-v8a` 选择原生构建目标。实际 APK 的 ELF、原生库存与 loader 摘要继续由现有产物检查器验证。

## 发布证据

最终 APK 的 badging 校验精确版本、安装号、包名、ARM64 库清单和 debuggable 标记，签名检查复用仓库证书锚。构建 job 上传含源码 SHA 的交付 artifact，独立 publish job 核对源码身份和文件摘要，将标签绑定至同一提交，上传资产后转为正式 latest Release。工作流拒绝覆盖已有同名 Release。

每个命令步骤保存完整输出，构建与发布 job 通过 `always()` 上传日志。构建证据包含 Kotlin 测试结果、报告、插件锁解析与已生成的 APK 校验记录。回归入口为 `node --test scripts/release-arm64-workflow.test.mjs`。

## 验证状态

发布链已经过本地 Shell 语法和嵌入 Python 语法检查。首次云端构建、最终 APK 安装与 ARM64 真机运行结果待实际执行后记录。rc2 兼容性结论须结合锁校验、构建门禁及设备证据确认。
